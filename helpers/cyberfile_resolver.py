import hmac
import html as html_lib
import http.client
import http.cookiejar
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from _deadline import run as run_with_deadline

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
PROXY_HOST = '127.0.0.1'
PROXY_PORT = 29481
# The proxy is reachable by anything on this machine (and by any page that can talk to
# localhost), so every request must carry the token minted at spawn time, and the only
# hosts it will fetch are Cyberfile storage nodes. Without both, `?url=` made it an open
# proxy / SSRF primitive into localhost and the LAN.
PROXY_TOKEN_DIR = os.path.join(os.environ.get('APPDATA') or tempfile.gettempdir(), 'mpv')
PROXY_TOKEN_PATH = os.path.join(PROXY_TOKEN_DIR, 'cyberfile_proxy.token')
PROXY_TOKEN_HEADER = 'token'
ALLOWED_UPSTREAM_SUFFIXES = ('cyberfile.me', 'cyberfile.su')


def proxy_token():
    """Read (or mint) this machine's proxy token, kept user-only in the temp dir."""
    try:
        with open(PROXY_TOKEN_PATH, 'r', encoding='utf-8') as f:
            token = f.read().strip()
        if token:
            return token
    except OSError:
        pass
    token = secrets.token_hex(16)
    try:
        fd = os.open(PROXY_TOKEN_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(token)
    except OSError:
        pass
    return token


def is_allowed_upstream(hostname):
    host = (hostname or '').lower().rstrip('.')
    return any(host == suffix or host.endswith('.' + suffix) for suffix in ALLOWED_UPSTREAM_SUFFIXES)


def token_matches(supplied):
    expected = proxy_token()
    return bool(expected) and hmac.compare_digest(str(supplied or ''), expected)

def get_candidate_passwords(url):
    passwords = []
    # 1. From URL fragment / query: #password=secret or ?password=secret or #secret
    m = re.search(r'[#&]password=([^&#]+)', url, re.IGNORECASE)
    if m:
        passwords.append(urllib.parse.unquote(m.group(1)))
    else:
        parsed = urllib.parse.urlparse(url)
        frag = parsed.fragment
        if frag and not frag.startswith('fileId=') and not frag.startswith('mpv'):
            passwords.append(urllib.parse.unquote(frag))

    # 2. From mpv/passwords.txt
    pw_file = os.path.join(os.environ.get('APPDATA', ''), 'mpv', 'passwords.txt')
    if os.path.exists(pw_file):
        try:
            with open(pw_file, 'r', encoding='utf-8', errors='ignore') as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith('#'):
                        continue
                    if ':' in line:
                        prefix, pw = line.split(':', 1)
                        if prefix.lower() in url.lower():
                            passwords.append(pw.strip())
                    else:
                        passwords.append(line)
        except Exception:
            pass

    return list(dict.fromkeys(passwords))

# --- Single-Connection Upstream Serializer Proxy ---
# FFmpeg's libavformat/http.c (http_seek_internal) opens a new HTTP connection BEFORE closing
# the old connection (old_hd). Because Cyberfile storage nodes (p1.cyberfile.me) enforce
# limit_conn=1 per IP (CyberfileSu.java: getMaxChunks=1), overlapping connections during MP4
# moov-atom end-of-file seeks or user timeline scrubs trigger HTTP 429 Too Many Requests.
# This proxy forcibly closes the active upstream socket before opening the new range request.

_state_lock = threading.Lock()
_upstream_lock = threading.Lock()
_active_gen = 0
_active_conns = []
_last_activity = time.time()

def _abort_active_upstreams():
    global _active_gen
    with _state_lock:
        _active_gen += 1
        gen = _active_gen
        conns = list(_active_conns)
        _active_conns.clear()
    for conn, resp in conns:
        try:
            if resp and getattr(resp, 'fp', None):
                resp.fp.close()
        except Exception:
            pass
        try:
            if conn and getattr(conn, 'sock', None):
                conn.sock.shutdown(socket.SHUT_RDWR)
        except Exception:
            pass
        try:
            if conn:
                conn.close()
        except Exception:
            pass
    return gen

class CyberfileSerialProxyHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, format, *args):
        pass

    def do_GET(self):
        global _last_activity
        _last_activity = time.time()

        if self.path.startswith('/ping'):
            ping_qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if not token_matches((ping_qs.get(PROXY_TOKEN_HEADER) or [''])[0]):
                self.send_error(403, 'bad or missing proxy token')
                return
            body = b'pong'
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(body)
            return

        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != '/stream':
            self.send_error(404)
            return

        qs = urllib.parse.parse_qs(parsed.query)
        if not token_matches((qs.get(PROXY_TOKEN_HEADER) or [''])[0]):
            self.send_error(403, 'bad or missing proxy token')
            return
        target_url = (qs.get('url') or [None])[0]
        if not target_url:
            self.send_error(400)
            return
        if not is_allowed_upstream(urllib.parse.urlparse(target_url).hostname):
            self.send_error(403, 'upstream host not allowed')
            return

        # 1. Immediately abort any previous upstream connection (e.g. FFmpeg's old_hd)
        my_gen = _abort_active_upstreams()

        target_parsed = urllib.parse.urlparse(target_url)
        host = target_parsed.netloc
        path_and_query = target_parsed.path + ('?' + target_parsed.query if target_parsed.query else '')
        range_hdr = self.headers.get('Range')

        # 2. Serialize upstream connection creation so p1.cyberfile.me never sees >1 connection
        with _upstream_lock:
            with _state_lock:
                if my_gen != _active_gen:
                    return

            conn = None
            resp = None
            status = 502
            for attempt in range(6):
                with _state_lock:
                    if my_gen != _active_gen:
                        return
                if attempt > 0:
                    time.sleep(0.25 * attempt)
                else:
                    # Brief 35ms settle delay so remote Nginx processes the TCP RST/FIN from old_hd
                    time.sleep(0.035)

                try:
                    if target_parsed.scheme == 'https':
                        conn = http.client.HTTPSConnection(host, timeout=15)
                    else:
                        conn = http.client.HTTPConnection(host, timeout=15)

                    req_headers = {
                        'User-Agent': USER_AGENT,
                        'Referer': 'https://cyberfile.me/',
                        'Accept': '*/*',
                        'Connection': 'close'
                    }
                    if range_hdr:
                        req_headers['Range'] = range_hdr

                    conn.request('GET', path_and_query, headers=req_headers)
                    resp = conn.getresponse()
                    status = resp.status

                    if status == 429:
                        try:
                            resp.read()
                        except Exception:
                            pass
                        conn.close()
                        conn = None
                        resp = None
                        continue
                    break
                except Exception:
                    if conn:
                        try:
                            conn.close()
                        except Exception:
                            pass
                    conn = None
                    resp = None

            if not resp:
                try:
                    self.send_error(status, 'Upstream Unavailable')
                except Exception:
                    pass
                return

            with _state_lock:
                if my_gen != _active_gen:
                    try:
                        if conn:
                            conn.close()
                    except Exception:
                        pass
                    return
                _active_conns.append((conn, resp))

        # 3. Forward headers & stream body to FFmpeg
        try:
            self.send_response(resp.status)
            forward_keys = {'content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'}
            for k, v in resp.getheaders():
                if k.lower() in forward_keys:
                    self.send_header(k, v)
            self.send_header('Connection', 'close')
            self.end_headers()

            while True:
                with _state_lock:
                    if my_gen != _active_gen:
                        break
                chunk = resp.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
                _last_activity = time.time()
        except Exception:
            pass
        finally:
            try:
                if resp and getattr(resp, 'fp', None):
                    resp.fp.close()
            except Exception:
                pass
            try:
                if conn:
                    conn.close()
            except Exception:
                pass

def run_proxy_daemon():
    try:
        server = ThreadingHTTPServer((PROXY_HOST, PROXY_PORT), CyberfileSerialProxyHandler)
        server.daemon_threads = True
    except Exception:
        return

    def idle_watchdog():
        while True:
            time.sleep(60)
            if time.time() - _last_activity > 600:
                os._exit(0)

    threading.Thread(target=idle_watchdog, daemon=True).start()
    server.serve_forever()

_skip_go_proxy = False


def _is_compiled():
    """True under Nuitka (it defines ``__compiled__``; ``sys.frozen`` is the PyInstaller flag)."""
    return bool(getattr(sys, 'frozen', False)) or globals().get('__compiled__') is not None


def _helpers_dir():
    """Install location of the helpers; ``__file__`` is inside the Nuitka temp dir when frozen."""
    if _is_compiled():
        return os.path.join(os.environ.get('APPDATA', ''), 'mpv', 'helpers')
    return os.path.dirname(os.path.abspath(__file__))


def proxy_daemon_candidates():
    """Daemons to try, best first: the compiled Go proxy, then this file's own mode.

    Both speak the same token contract. The Python fallback matters on locked-down hosts:
    a per-process firewall (simplewall here) blocks a freshly built binary from dialling
    out until it is allowlisted, so a Go daemon that starts but cannot reach the network
    simply never answers /ping and the next candidate takes over.
    """
    candidates = []
    bin_path = os.path.join(_helpers_dir(), 'bin', 'cyberfile-proxy.exe')
    # A firewalled binary fails the upstream probe; do not pay its start-up twice per process.
    if os.path.isfile(bin_path) and not _skip_go_proxy:
        candidates.append([bin_path])
    if _is_compiled():
        # Frozen dispatcher: sys.executable is resolver.exe, which owns --proxy-daemon.
        candidates.append([sys.executable, '--proxy-daemon'])
    else:
        candidates.append([sys.executable, os.path.abspath(__file__), '--proxy-daemon'])
    return candidates


def _proxy_ready(ping_url, attempts, delay):
    for _ in range(attempts):
        try:
            with urllib.request.urlopen(ping_url, timeout=0.3) as r:
                if r.read() == b'pong':
                    return True
        except Exception:
            pass
        time.sleep(delay)
    return False


def _proxy_can_reach_upstream():
    """One tiny real stream through the proxy: /ping alone proves nothing.

    A per-process firewall (simplewall) lets the daemon bind and answer /ping while every
    outbound dial fails with WSAEACCES, which surfaces only as a 502 on /stream. Probing
    the actual path is what distinguishes "proxy up" from "proxy useful".
    """
    probe = (f'http://{PROXY_HOST}:{PROXY_PORT}/stream?url='
             + urllib.parse.quote('https://cyberfile.me/', safe='')
             + f'&{PROXY_TOKEN_HEADER}={urllib.parse.quote(proxy_token())}')
    req = urllib.request.Request(probe, headers={'Range': 'bytes=0-0'})
    try:
        with urllib.request.urlopen(req, timeout=4) as r:
            return int(getattr(r, 'status', 200)) < 500
    except urllib.error.HTTPError as e:
        return e.code < 500
    except Exception:
        return False


def _kill_port_owner():
    """Stop a daemon we did not spawn (e.g. a broken one left by an earlier run)."""
    if sys.platform != 'win32':
        return
    try:
        out = subprocess.run(['netstat', '-ano', '-p', 'TCP'], check=False, capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return
    for line in out.splitlines():
        parts = line.split()
        if (len(parts) >= 5 and parts[0].upper() == 'TCP' and parts[1].endswith(f':{PROXY_PORT}')
                and parts[3].upper() == 'LISTENING'):
            try:
                subprocess.run(['taskkill', '/PID', parts[4], '/F'], check=False,
                               capture_output=True, timeout=10)
            except Exception:
                pass


def ensure_proxy_daemon():
    ping_url = f'http://{PROXY_HOST}:{PROXY_PORT}/ping?{PROXY_TOKEN_HEADER}={urllib.parse.quote(proxy_token())}'
    if _proxy_ready(ping_url, 1, 0):
        if _proxy_can_reach_upstream():
            return True
        _kill_port_owner()
        time.sleep(0.3)

    creationflags = 0
    if sys.platform == 'win32':
        # DETACHED_PROCESS so the daemon outlives mpv; CREATE_NO_WINDOW is ignored when
        # combined with it, and CREATE_NEW_PROCESS_GROUP keeps Ctrl+C from reaching it.
        creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP

    for command in proxy_daemon_candidates():
        proc = None
        try:
            proc = subprocess.Popen(
                command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
                close_fds=True
            )
        except Exception:
            continue
        # The Go daemon binds instantly; the Python one needs interpreter startup.
        if _proxy_ready(ping_url, 40, 0.05) and _proxy_can_reach_upstream():
            return True
        # Started but useless (firewalled binary, broken build): take it down, try the next.
        global _skip_go_proxy
        if os.path.basename(command[0]).lower() == 'cyberfile-proxy.exe':
            _skip_go_proxy = True
        try:
            if proc and proc.poll() is None:
                proc.kill()
        except Exception:
            pass
        _kill_port_owner()
        time.sleep(0.3)
    return False

def resolve_cyberfile_file(url):
    m_dom = re.match(r'^https?://(?:www\.)?(cyberfile\.(?:me|su))/', url, re.IGNORECASE)
    if not m_dom:
        return {'success': False, 'error': 'Invalid Cyberfile URL'}
    domain = m_dom.group(1).lower()

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    opener.addheaders = [('User-Agent', USER_AGENT)]

    # 1. Check if internal fileId or password was passed in URL fragment (#fileId=12345&password=...)
    fid_m = re.search(r'[#&]fileId=(\d+)', url)
    file_id = fid_m.group(1) if fid_m else None
    pass_m = re.search(r'[#&]password=([^&#]+)', url)
    file_password = urllib.parse.unquote(pass_m.group(1)) if pass_m else None
    clean_url = url.split('#')[0]

    # 2. If no fileId in fragment, scrape showFileInformation(fileId) from landing page
    if not file_id:
        for attempt in range(4):
            try:
                with opener.open(clean_url, timeout=15) as resp:
                    page_html = resp.read().decode('utf-8', 'ignore')
                m_fid = re.search(r'showFileInformation\((\d+)\)', page_html)
                if m_fid:
                    file_id = m_fid.group(1)
                break
            except urllib.error.HTTPError as e:
                if e.code == 429 and attempt < 3:
                    time.sleep(0.6 * (attempt + 1))
                    continue
                return {'success': False, 'error': f'Failed to fetch Cyberfile page: {e}'}
            except Exception as e:
                return {'success': False, 'error': f'Failed to fetch Cyberfile page: {e}'}

    if not file_id:
        return {'success': False, 'error': 'Could not extract internal Cyberfile fileId'}

    # 3. Query /account/ajax/file_details (YetiShareCore.requestFileDetailsNewYetiShare) with 429 backoff
    post_params = {'u': file_id}
    if file_password:
        post_params['filePassword'] = file_password
    else:
        post_params['p'] = 'true'
    post_data = urllib.parse.urlencode(post_params).encode('utf-8')

    data = None
    last_err = None
    for attempt in range(5):
        req = urllib.request.Request(
            f'https://{domain}/account/ajax/file_details',
            data=post_data,
            headers={
                'User-Agent': USER_AGENT,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                'Referer': clean_url
            }
        )
        try:
            with opener.open(req, timeout=15) as resp2:
                data = json.loads(resp2.read().decode('utf-8', 'ignore'))
                break
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code == 429 and attempt < 4:
                time.sleep(0.5 * (attempt + 1))
                continue
            break
        except Exception as e:
            last_err = e
            break

    if not isinstance(data, dict):
        return {'success': False, 'error': f'Failed to query file_details: {last_err}'}

    detail_html = data.get('html') or ''
    if not detail_html:
        return {'success': False, 'error': 'Empty HTML in file_details response'}

    # 4. Extract direct stream URL (YetiShareCore.getDllink patterns)
    def extract_stream_url(h):
        patterns = [
            r'<source[^>]+src=[\'"]((?:https?:)?//[^\'"]+?download_token=[A-Za-z0-9]+[^\'"]*?)[\'"]',
            r'openUrl\(\s*[\'"]((?:https?:)?//[^\'"]+?download_token=[A-Za-z0-9]+[^\'"]*?)[\'"]',
            r'[\'"]((?:https?:)?//[^\'"]+?download_token=[A-Za-z0-9]+[^\'"]*?)[\'"]'
        ]
        for pat in patterns:
            m_dl = re.search(pat, h)
            if m_dl:
                su = m_dl.group(1).replace('\\/', '/')
                su = html_lib.unescape(su)
                if su.startswith('//'):
                    su = 'https:' + su
                return su
        return None

    stream_url = extract_stream_url(detail_html)

    # 4b. Password challenge retry: If password protected or stream URL missing, try candidate passwords
    if not stream_url:
        candidates = get_candidate_passwords(url)
        for pw in candidates:
            for p_key in ['filePassword', 'folderPassword']:
                retry_params = {'u': file_id, p_key: pw}
                retry_data = urllib.parse.urlencode(retry_params).encode('utf-8')
                retry_req = urllib.request.Request(
                    f'https://{domain}/account/ajax/file_details',
                    data=retry_data,
                    headers={
                        'User-Agent': USER_AGENT,
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'X-Requested-With': 'XMLHttpRequest',
                        'Referer': clean_url
                    }
                )
                try:
                    with opener.open(retry_req, timeout=15) as r_resp:
                        r_json = json.loads(r_resp.read().decode('utf-8', 'ignore'))
                        r_html = r_json.get('html') or ''
                        su = extract_stream_url(r_html)
                        if su:
                            stream_url = su
                            data = r_json
                            detail_html = r_html
                            break
                except Exception:
                    pass
            if stream_url:
                break

    if not stream_url:
        if 'password' in detail_html.lower():
            return {'success': False, 'error': 'Password required for this file. Append #password=... or add to mpv/passwords.txt'}
        return {'success': False, 'error': 'Could not locate download_token stream URL'}

    # 5. Probe the storage node to verify the file payload actually exists
    probe_req = urllib.request.Request(
        stream_url,
        headers={
            'User-Agent': USER_AGENT,
            'Referer': clean_url,
            'Range': 'bytes=0-0'
        }
    )
    try:
        with urllib.request.urlopen(probe_req, timeout=6) as probe_resp:
            content_type = (probe_resp.headers.get('Content-Type') or '').lower()
            if 'text/html' in content_type:
                return {'success': False, 'error': 'File payload is missing on storage node (HTTP 404: File cannot be located)'}
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {'success': False, 'error': 'File payload is missing on storage node (HTTP 404: File cannot be located)'}
        elif e.code == 410:
            return {'success': False, 'error': 'File has expired or been removed from storage node'}
    except Exception:
        # Ignore network glitches/timeouts and proceed
        pass

    # 6. Extract filename
    filename = (data.get('page_title') or '').strip()
    if not filename:
        path_part = stream_url.split('?')[0].rstrip('/').split('/')[-1]
        filename = urllib.parse.unquote(path_part).replace('_', ' ')
    else:
        filename = html_lib.unescape(filename)

    # 7. Route through local single-connection serializer proxy to prevent FFmpeg seek 429s
    final_play_url = stream_url
    if ensure_proxy_daemon():
        final_play_url = (f'http://{PROXY_HOST}:{PROXY_PORT}/stream?url={urllib.parse.quote(stream_url, safe="")}'
                          f'&{PROXY_TOKEN_HEADER}={urllib.parse.quote(proxy_token())}')

    return {
        'success': True,
        'url': final_play_url,
        'raw_url': stream_url,
        'filename': filename,
        'file_id': file_id
    }

def main():
    if len(sys.argv) >= 2 and sys.argv[1] == '--proxy-daemon':
        run_proxy_daemon()
        return

    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'No URL provided'}))
        sys.exit(1)

    target_url = sys.argv[1].strip()
    result = run_with_deadline(lambda: resolve_cyberfile_file(target_url), 90, 'Cyberfile resolver')
    print(json.dumps(result))

if __name__ == '__main__':
    main()
