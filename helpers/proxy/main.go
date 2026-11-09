// Command cyberfile-proxy serialises MPV's range requests onto Cyberfile storage nodes.
//
// Cyberfile storage nodes allow one connection per IP (JDownloader's CyberfileSu sets
// getMaxChunks() == 1), while FFmpeg opens the next connection before closing the previous
// one when it seeks - so MP4 moov-atom seeks and timeline scrubs answer HTTP 429. This
// server keeps at most one upstream connection alive: a new /stream request cancels the
// previous upstream before dialling, then retries 429s with backoff.
//
// Security: loopback bind, per-install token, hard upstream allowlist. Unlike the Python
// helper it replaces, an unauthenticated caller cannot drive it into localhost or the LAN.
package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	listenAddr    = "127.0.0.1:29481"
	tokenParam    = "token"
	idleTimeout   = 10 * time.Minute
	requestUA     = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
	referer       = "https://cyberfile.me/"
	maxAttempts   = 6
	copyChunkSize = 64 * 1024
)

var (
	allowedSuffixes = []string{"cyberfile.me", "cyberfile.su"}
	forwarded       = []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"}
	debug           = os.Getenv("CYBERFILE_PROXY_DEBUG") != ""
)

type server struct {
	mu         sync.Mutex
	cancelPrev context.CancelFunc
	gen        uint64
	lastActive atomic.Int64
	token      string
	client     *http.Client
}

func tokenPath() string {
	dir := os.Getenv("APPDATA")
	if dir == "" {
		return filepath.Join(os.TempDir(), "cyberfile_proxy.token")
	}
	return filepath.Join(dir, "mpv", "cyberfile_proxy.token")
}

// loadToken reuses the token the Python helper already minted, so both servers (and both
// generations of the resolver) stay interchangeable.
func loadToken() (string, error) {
	path := tokenPath()
	if data, err := os.ReadFile(path); err == nil {
		if token := strings.TrimSpace(string(data)); token != "" {
			return token, nil
		}
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	token := hex.EncodeToString(raw)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err == nil {
		_ = os.WriteFile(path, []byte(token+"\n"), 0o600)
	}
	return token, nil
}

func allowedHost(hostname string) bool {
	host := strings.ToLower(strings.TrimSuffix(hostname, "."))
	for _, suffix := range allowedSuffixes {
		if host == suffix || strings.HasSuffix(host, "."+suffix) {
			return true
		}
	}
	return false
}

func (s *server) authorized(r *http.Request) bool {
	supplied := r.URL.Query().Get(tokenParam)
	if supplied == "" || len(supplied) != len(s.token) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(supplied), []byte(s.token)) == 1
}

func (s *server) touch() { s.lastActive.Store(time.Now().UnixNano()) }

// supersede cancels whatever upstream the previous request owns, then claims the slot.
// The returned generation lets release() avoid clearing a newer request's slot.
func (s *server) supersede(cancel context.CancelFunc) uint64 {
	s.mu.Lock()
	previous := s.cancelPrev
	s.gen++
	generation := s.gen
	s.cancelPrev = cancel
	s.mu.Unlock()
	if previous != nil {
		previous()
	}
	return generation
}

func (s *server) release(generation uint64, cancel context.CancelFunc) {
	s.mu.Lock()
	if s.gen == generation {
		s.cancelPrev = nil
	}
	s.mu.Unlock()
	cancel()
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.touch()
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	switch r.URL.Path {
	case "/ping":
		if !s.authorized(r) {
			http.Error(w, "bad or missing proxy token", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Type", "text/plain")
		_, _ = io.WriteString(w, "pong")
	case "/stream":
		s.stream(w, r)
	default:
		http.NotFound(w, r)
	}
}

func (s *server) stream(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		http.Error(w, "bad or missing proxy token", http.StatusForbidden)
		return
	}
	raw := r.URL.Query().Get("url")
	if raw == "" {
		http.Error(w, "missing url", http.StatusBadRequest)
		return
	}
	target, err := url.Parse(raw)
	if err != nil || (target.Scheme != "https" && target.Scheme != "http") || !allowedHost(target.Hostname()) {
		http.Error(w, "upstream host not allowed", http.StatusForbidden)
		return
	}

	ctx, cancel := context.WithCancel(r.Context())
	generation := s.supersede(cancel)
	defer s.release(generation, cancel)

	resp, err := s.fetchUpstream(ctx, target, r.Header.Get("Range"))
	if err != nil {
		http.Error(w, "upstream unavailable", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	for _, name := range forwarded {
		if value := resp.Header.Get(name); value != "" {
			w.Header().Set(name, value)
		}
	}
	w.WriteHeader(resp.StatusCode)

	flusher, _ := w.(http.Flusher)
	chunk := make([]byte, copyChunkSize)
	for {
		if ctx.Err() != nil {
			return
		}
		n, readErr := resp.Body.Read(chunk)
		if n > 0 {
			if _, writeErr := w.Write(chunk[:n]); writeErr != nil {
				return
			}
			s.touch()
			if flusher != nil {
				flusher.Flush()
			}
		}
		if readErr != nil {
			if !errors.Is(readErr, io.EOF) {
				return
			}
			return
		}
	}
}

func (s *server) fetchUpstream(ctx context.Context, target *url.URL, rangeHeader string) (*http.Response, error) {
	var lastErr error
	for attempt := 0; attempt < maxAttempts; attempt++ {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(backoff(attempt)):
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", requestUA)
		req.Header.Set("Referer", referer)
		req.Header.Set("Accept", "*/*")
		req.Header.Set("Connection", "close")
		if rangeHeader != "" {
			req.Header.Set("Range", rangeHeader)
		}

		resp, err := s.client.Do(req)
		if err != nil {
			lastErr = err
			if debug {
				log.Printf("upstream attempt %d failed: %v", attempt, err)
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			continue
		}
		if resp.StatusCode == http.StatusTooManyRequests {
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			lastErr = errors.New("upstream answered 429")
			if debug {
				log.Printf("upstream attempt %d answered 429", attempt)
			}
			continue
		}
		return resp, nil
	}
	if lastErr == nil {
		lastErr = errors.New("no upstream response")
	}
	if debug {
		log.Printf("giving up on %s: %v", target.Redacted(), lastErr)
	}
	return nil, lastErr
}

// backoff: a short settle delay before the first dial so the node has seen the previous
// socket close, then a linear ramp for 429 retries (250ms, 500ms, ...).
func backoff(attempt int) time.Duration {
	if attempt == 0 {
		return 35 * time.Millisecond
	}
	return time.Duration(attempt) * 250 * time.Millisecond
}

func main() {
	token, err := loadToken()
	if err != nil {
		log.Fatalf("cyberfile-proxy: cannot load token: %v", err)
	}
	transport := &http.Transport{
		Proxy:               nil,
		DisableKeepAlives:   true,
		MaxIdleConnsPerHost: 1,
		IdleConnTimeout:     30 * time.Second,
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSHandshakeTimeout: 15 * time.Second,
		ForceAttemptHTTP2:   false,
	}
	client := &http.Client{Transport: transport}
	// A redirect may only stay inside the allowlist: otherwise a Cyberfile URL could bounce the
	// proxy onto any host, which is the same SSRF primitive the token exists to prevent.
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return errors.New("too many redirects")
		}
		if !allowedHost(req.URL.Hostname()) {
			return errors.New("redirect target not allowed: " + req.URL.Hostname())
		}
		return nil
	}
	srv := &server{token: token, client: client}

	srv.touch()
	listener, err := net.Listen("tcp", listenAddr)
	if err != nil {
		// Another instance already owns the port; that one is serving.
		return
	}
	httpServer := &http.Server{Handler: srv, ReadHeaderTimeout: 15 * time.Second}

	go func() {
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			last := time.Unix(0, srv.lastActive.Load())
			if time.Since(last) > idleTimeout {
				_ = httpServer.Close()
				return
			}
		}
	}()

	_ = httpServer.Serve(listener)
}