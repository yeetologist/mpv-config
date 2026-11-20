"""PPV.st / taifood-blog.asia live stream resolver for mpv.

Supports:
- https://ppv.st/live/<uri_name> (and mirror domains ppv.tj, ppvs.pk, ppv.rw, ppv.ms, ppv.bi, ppv.ug)
- https://taifood-blog.asia/embed/<uri_name>

For ppv.* URLs, queries api.ppv.st/api/streams (with api.ppv.cx fallback) to resolve the
stream title and embed iframe URL, delegates to ppv_playwright_resolver.js to capture the
.m3u8 URL, and spawns a short-lived local HTTP proxy that strips the CDN's fake
RIFF/WEBPVP8L header from each MPEG-TS segment so ffmpeg/mpv can play it.
"""

import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

PPV_DOMAINS = {
    'ppv.st',
    'ppv.tj',
    'ppvs.pk',
    'ppv.rw',
    'ppv.ms',
    'ppv.bi',
    'ppv.ug',
}

EMBED_DOMAINS = {
    'taifood-blog.asia',
}

API_ENDPOINTS = (
    'https://api.ppv.st/api/streams',
    'https://api.ppv.cx/api/streams',
)


def _is_compiled():
    return bool(getattr(sys, 'frozen', False)) or globals().get('__compiled__') is not None


def _helpers_dir():
    if _is_compiled():
        return os.path.join(os.environ.get('APPDATA', ''), 'mpv', 'helpers')
    return os.path.dirname(os.path.abspath(__file__))


def _lookup_ppv_stream(uri_name):
    """Look up stream metadata (name, iframe URL) from the PPV API."""
    target = uri_name.strip('/')
    for endpoint in API_ENDPOINTS:
        try:
            req = urllib.request.Request(
                endpoint,
                headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'},
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode('utf-8', 'replace'))
        except Exception:
            continue

        for cat in data.get('streams') or []:
            for stream in cat.get('streams') or []:
                if (stream.get('uri_name') or '').strip('/') == target:
                    return stream.get('name'), stream.get('iframe')
                for sub in stream.get('substreams') or []:
                    if (sub.get('uri_name') or '').strip('/') == target:
                        return sub.get('name') or stream.get('name'), sub.get('iframe')
    return None, None


def _run_playwright(embed_url, referer):
    js_path = os.path.join(_helpers_dir(), 'ppv_playwright_resolver.js')
    if not os.path.exists(js_path):
        return {'success': False, 'error': f'Playwright helper not found: {js_path}'}

    try:
        proc = subprocess.run(
            ['node', js_path, embed_url, referer], check=False,
            capture_output=True,
            text=True,
            encoding='utf-8',
            timeout=30,
        )
    except FileNotFoundError:
        return {'success': False, 'error': 'Node.js is required for PPV stream resolution'}
    except subprocess.TimeoutExpired:
        return {'success': False, 'error': 'Playwright resolver timed out'}

    stdout = (proc.stdout or '').strip()
    if not stdout:
        err = (proc.stderr or '').strip() or f'Node exited with status {proc.returncode}'
        return {'success': False, 'error': err}

    try:
        return json.loads(stdout.splitlines()[-1])
    except json.JSONDecodeError:
        return {'success': False, 'error': f'Invalid JSON from Playwright helper: {stdout[:200]}'}


def _strip_fake_header(data):
    """Strip the CDN's fake RIFF/WEBPVP8L prefix before the 188-byte MPEG-TS sync."""
    if data.startswith(b'\x47'):
        return data
    limit = min(len(data) - 376, 512)
    for i in range(max(0, limit)):
        if data[i] == 0x47 and data[i + 188] == 0x47 and data[i + 376] == 0x47:
            return data[i:]
    return data


def _fetch_bytes(url, referer):
    headers = {'User-Agent': USER_AGENT}
    if referer:
        headers['Referer'] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.read(), resp.geturl()


def _resolve_media_playlist(master_url, referer):
    body, final_url = _fetch_bytes(master_url, referer)
    text = body.decode('utf-8', 'replace')
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.startswith('#')]
    if '#EXT-X-STREAM-INF' in text and lines:
        media_url = urllib.parse.urljoin(final_url, lines[-1])
        body, final_url = _fetch_bytes(media_url, referer)
        text = body.decode('utf-8', 'replace')
    return text, final_url


def run_proxy(port, m3u8_url, referer):
    last_hit = [time.monotonic()]

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # name must match base signature
            pass

        def do_GET(self):
            last_hit[0] = time.monotonic()
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == '/ping':
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'ok')
                return

            if parsed.path == '/playlist.m3u8':
                try:
                    text, base_url = _resolve_media_playlist(m3u8_url, referer)
                except Exception as exc:
                    self.send_error(502, str(exc))
                    return
                out = []
                for line in text.splitlines():
                    s = line.strip()
                    if s and not s.startswith('#'):
                        seg_abs = urllib.parse.urljoin(base_url, s)
                        out.append(f'http://127.0.0.1:{port}/seg?u={urllib.parse.quote(seg_abs, safe="")}')
                    else:
                        out.append(line)
                payload = ('\n'.join(out) + '\n').encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/vnd.apple.mpegurl')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return

            if parsed.path == '/seg':
                qs = urllib.parse.parse_qs(parsed.query)
                seg_url = (qs.get('u') or [''])[0]
                if not seg_url:
                    self.send_error(400, 'missing u')
                    return
                try:
                    raw, _ = _fetch_bytes(seg_url, referer)
                    clean = _strip_fake_header(raw)
                except Exception as exc:
                    self.send_error(502, str(exc))
                    return
                self.send_response(200)
                self.send_header('Content-Type', 'video/mp2t')
                self.send_header('Content-Length', str(len(clean)))
                self.end_headers()
                self.wfile.write(clean)
                return

            self.send_error(404)

    def watchdog():
        while time.monotonic() - last_hit[0] < 60:
            time.sleep(5)
        os._exit(0)

    threading.Thread(target=watchdog, daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()


def _start_proxy(m3u8_url, referer):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]

    if _is_compiled():
        exe = os.path.join(_helpers_dir(), 'bin', 'resolver.exe')
        if not os.path.exists(exe):
            exe = os.path.abspath(sys.argv[0])
        candidates = [
            [exe, '--ppv-proxy', str(port), m3u8_url, referer],
            ['python', os.path.join(_helpers_dir(), 'ppv_resolver.py'), '--proxy', str(port), m3u8_url, referer],
        ]
    else:
        candidates = [
            [sys.executable, os.path.abspath(__file__), '--proxy', str(port), m3u8_url, referer],
        ]

    creationflags = 0
    if sys.platform == 'win32':
        creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP

    ping_url = f'http://127.0.0.1:{port}/ping'
    for cmd in candidates:
        try:
            subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
                close_fds=True,
            )
        except Exception:
            continue
        for _ in range(40):
            try:
                with urllib.request.urlopen(ping_url, timeout=0.5) as resp:
                    if resp.status == 200:
                        return f'http://127.0.0.1:{port}/playlist.m3u8'
            except Exception:
                time.sleep(0.05)
    return None


def resolve_ppv(url):
    if not url:
        return {'success': False, 'error': 'No URL provided'}

    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or '').lower().removeprefix('www.')
    path = parsed.path or '/'

    title = None
    embed_url = None
    referer = 'https://ppv.st/'

    if host in PPV_DOMAINS:
        if not path.startswith('/live/'):
            return {'success': False, 'error': f'Unsupported PPV path: {path}'}
        uri_name = path[len('/live/'):].strip('/')
        if not uri_name:
            return {'success': False, 'error': 'Missing stream path after /live/'}
        referer = f'{parsed.scheme or "https"}://{host}/'
        title, embed_url = _lookup_ppv_stream(uri_name)
        if not embed_url:
            embed_url = f'https://taifood-blog.asia/embed/{uri_name}'
    elif host in EMBED_DOMAINS:
        embed_url = url
        title = path.rstrip('/').split('/')[-1] or 'PPV Stream'
    else:
        return {'success': False, 'error': f'Unsupported host: {host}'}

    result = _run_playwright(embed_url, referer)
    if not result.get('success') or not result.get('url'):
        return {'success': False, 'error': result.get('error') or 'Failed to capture .m3u8 stream'}

    embed_parsed = urllib.parse.urlparse(embed_url)
    embed_origin = f'{embed_parsed.scheme or "https"}://{embed_parsed.netloc}/'

    proxy_url = _start_proxy(result['url'], embed_origin)
    if not proxy_url:
        return {'success': False, 'error': 'Failed to start local HLS proxy'}

    out = {
        'success': True,
        'url': proxy_url,
    }
    if title:
        out['name'] = title
    return out


def cli(url):
    return run_with_deadline(lambda: resolve_ppv(url), 35.0, 'PPV')


def main():
    if len(sys.argv) >= 4 and sys.argv[1] == '--proxy':
        run_proxy(int(sys.argv[2]), sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else '')
        return
    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'No URL provided'}))
        return
    print(json.dumps(cli(sys.argv[1])))


if __name__ == '__main__':
    main()
