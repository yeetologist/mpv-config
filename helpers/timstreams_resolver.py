"""TimStreams (tim-streams.com / timst.top / timst.cfd) live stream resolver for mpv.

Resolves /watch/<slug> via the site's JSON API, decodes the embed page's XOR-obfuscated
ticket URL, unpacks the ticket into the HLS master playlist URL, and serves a short-lived
local HTTP proxy that decodes pixel-packed PNG segments (KWP1 + kwLn) into MPEG-TS.
"""

from __future__ import annotations

import io
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if isinstance(sys.stdout, io.TextIOWrapper):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except (OSError, ValueError):
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
SUPPORTED_HOSTS = {'tim-streams.com', 'timst.top', 'timst.cfd'}
OBFUSCATED_RE = re.compile(r'var _\w+=\[([0-9,]+)\],_\w+=(\d+),_\w+=(\d+)')
CFG_RE = re.compile(r'var CFG\s*=\s*(\{.*?\});')
FETCH_ERRORS = (OSError, urllib.error.URLError, ValueError, json.JSONDecodeError, zlib.error, struct.error)


def _is_compiled() -> bool:
    return bool(getattr(sys, 'frozen', False)) or globals().get('__compiled__') is not None


def _helpers_dir() -> str:
    if _is_compiled():
        return os.path.join(os.environ.get('APPDATA', ''), 'mpv', 'helpers')
    return os.path.dirname(os.path.abspath(__file__))


def _fetch_bytes(url: str, referer: str = '') -> tuple[bytes, str]:
    headers = {'User-Agent': USER_AGENT}
    if referer:
        headers['Referer'] = referer
        headers['Origin'] = referer.rstrip('/')
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.read(), resp.geturl()


def decode_pixel_png(data: bytes) -> bytes:
    """Decode a pixel-packed PNG (KWP1/kwLn) into raw MPEG-TS; pass non-PNG bytes through."""
    if len(data) < 24 or not data.startswith(b'\x89PNG\r\n\x1a\n'):
        return data

    pos, w, h, bit_depth, color_type, interlace, kwln = 8, 0, 0, 0, 0, 0, -1
    idat = bytearray()
    while pos + 12 <= len(data):
        length = struct.unpack('>I', data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        dstart, dend = pos + 8, pos + 8 + length
        if dend + 4 > len(data):
            raise ValueError(f'Truncated PNG chunk: {ctype!r}')
        if ctype == b'IHDR':
            w, h, bit_depth, color_type = struct.unpack('>IIBB', data[dstart : dstart + 10])
            interlace = data[dstart + 12]
        elif ctype == b'kwLn' and length == 4:
            kwln = struct.unpack('>I', data[dstart : dstart + 4])[0]
        elif ctype == b'IDAT':
            idat.extend(data[dstart:dend])
        elif ctype == b'IEND':
            break
        pos = dend + 4

    if bit_depth != 8 or interlace != 0:
        raise ValueError(f'Unsupported PNG layout: bit_depth={bit_depth}, interlace={interlace}')
    bpp = {0: 1, 2: 3, 4: 2, 6: 4}.get(color_type)
    if not bpp:
        raise ValueError(f'Unsupported PNG colorType={color_type}')

    filtered = zlib.decompress(bytes(idat))
    stride = w * bpp
    out = bytearray(h * stride)
    prev = bytearray(stride)
    fi = 0
    for y in range(h):
        f = filtered[fi]
        fi += 1
        row = filtered[fi : fi + stride]
        fi += stride
        base = y * stride
        if f == 0:
            out[base : base + stride] = row
        elif f == 1:
            for i in range(stride):
                left = out[base + i - bpp] if i >= bpp else 0
                out[base + i] = (row[i] + left) & 0xFF
        elif f == 2:
            for i in range(stride):
                out[base + i] = (row[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                left = out[base + i - bpp] if i >= bpp else 0
                out[base + i] = (row[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = out[base + i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                out[base + i] = (row[i] + pr) & 0xFF
        else:
            raise ValueError(f'Bad PNG filter {f}')
        prev = out[base : base + stride]

    if color_type in (4, 6):
        keep = 1 if color_type == 4 else 3
        stripped = bytearray(w * h * keep)
        for k in range(keep):
            stripped[k::keep] = out[k::bpp]
        payload = bytes(stripped)
    else:
        payload = bytes(out)

    if 0 <= kwln <= len(payload):
        payload = payload[:kwln]
    if len(payload) >= 8 and payload[:4] == b'KWP1':
        dlen = struct.unpack('>I', payload[4:8])[0]
        if 8 + dlen > len(payload):
            raise ValueError(f'KWP1 length {dlen} exceeds {len(payload) - 8}')
        return payload[8 : 8 + dlen]
    return payload


def _resolve_media_playlist(master_url: str, referer: str) -> tuple[str, str]:
    body, final_url = _fetch_bytes(master_url, referer)
    text = body.decode('utf-8', 'replace')
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.startswith('#')]
    if '#EXT-X-STREAM-INF' in text and lines:
        media_url = urllib.parse.urljoin(final_url, lines[-1])
        body, final_url = _fetch_bytes(media_url, referer)
        text = body.decode('utf-8', 'replace')
    return text, final_url


def run_proxy(port: int, m3u8_url: str, referer: str) -> None:
    last_hit = [time.monotonic()]

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            pass

        def do_GET(self) -> None:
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
                except FETCH_ERRORS as exc:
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
                    clean = decode_pixel_png(raw)
                except FETCH_ERRORS as exc:
                    self.send_error(502, str(exc))
                    return
                self.send_response(200)
                self.send_header('Content-Type', 'video/mp2t')
                self.send_header('Content-Length', str(len(clean)))
                self.end_headers()
                self.wfile.write(clean)
                return

            self.send_error(404)

    def watchdog() -> None:
        while time.monotonic() - last_hit[0] < 60:
            time.sleep(5)
        os._exit(0)

    threading.Thread(target=watchdog, daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()


def _start_proxy(m3u8_url: str, referer: str) -> str | None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]

    if _is_compiled():
        exe = os.path.join(_helpers_dir(), 'bin', 'resolver.exe')
        if not os.path.exists(exe):
            exe = os.path.abspath(sys.argv[0])
        candidates = [
            [exe, '--timstreams-proxy', str(port), m3u8_url, referer],
            ['python', os.path.join(_helpers_dir(), 'timstreams_resolver.py'), '--proxy', str(port), m3u8_url, referer],
        ]
    else:
        candidates = [
            [sys.executable, os.path.abspath(__file__), '--proxy', str(port), m3u8_url, referer],
        ]

    creationflags = 0
    if sys.platform == 'win32':
        creationflags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP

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
        except OSError:
            continue
        for _ in range(40):
            try:
                with urllib.request.urlopen(ping_url, timeout=0.5) as resp:
                    if resp.status == 200:
                        return f'http://127.0.0.1:{port}/playlist.m3u8'
            except (OSError, urllib.error.URLError):
                time.sleep(0.05)
    return None


def _extract_m3u8(embed_url: str, site_origin: str) -> tuple[str, str]:
    html_bytes, final_embed = _fetch_bytes(embed_url, site_origin)
    html = html_bytes.decode('utf-8', 'replace')
    m = OBFUSCATED_RE.search(html)
    if not m:
        raise ValueError('Obfuscated player script not found on embed page')
    arr = [int(x) for x in m.group(1).split(',')]
    k1, k2 = int(m.group(2)), int(m.group(3))
    decoded = ''.join(chr(((x ^ k1) - k2 + 256) % 256) for x in arr)
    cfg_match = CFG_RE.search(decoded)
    if not cfg_match:
        raise ValueError('Player CFG not found in decoded script')
    ticket_url = json.loads(cfg_match.group(1)).get('ticketUrl')
    if not ticket_url:
        raise ValueError('ticketUrl missing in player CFG')

    tk = ticket_url.rsplit('/', 1)[-1]
    ticket_bytes, _ = _fetch_bytes(ticket_url)
    if len(ticket_bytes) < 2:
        raise ValueError('Empty ticket response')
    seed = ticket_bytes[0]
    m3u8_url = ''.join(
        chr(ticket_bytes[i] ^ ord(tk[(i - 1) % len(tk)]) ^ ((seed + i - 1) & 0xFF))
        for i in range(1, len(ticket_bytes))
    )
    embed_parsed = urllib.parse.urlparse(final_embed)
    embed_origin = f'{embed_parsed.scheme or "https"}://{embed_parsed.netloc}/'
    return m3u8_url, embed_origin


def resolve_timstreams(url: str) -> dict[str, object]:
    if not url:
        return {'success': False, 'error': 'No URL provided'}

    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or '').lower().removeprefix('www.')
    if host not in SUPPORTED_HOSTS:
        return {'success': False, 'error': f'Unsupported host: {host}'}
    if not parsed.path.startswith('/watch/'):
        return {'success': False, 'error': f'Unsupported path: {parsed.path}'}

    slug = parsed.path[len('/watch/') :].strip('/')
    if not slug:
        return {'success': False, 'error': 'Missing stream slug after /watch/'}

    api_host = 'timst.top' if host == 'timst.cfd' else host
    site_origin = f'https://{api_host}/'
    try:
        api_bytes, _ = _fetch_bytes(f'https://{api_host}/api/watch/{slug}', site_origin)
        data = json.loads(api_bytes.decode('utf-8', 'replace'))
    except FETCH_ERRORS as exc:
        return {'success': False, 'error': f'Failed to fetch stream info: {exc}'}

    item = data.get('item') or {}
    streams = [s for s in (item.get('streams') or []) if isinstance(s, dict) and s.get('url')]
    if not streams:
        return {'success': False, 'error': 'No streams available for this event'}

    last_err = 'Failed to extract stream URL'
    m3u8_url = None
    embed_origin = ''
    for stream in streams:
        try:
            m3u8_url, embed_origin = _extract_m3u8(stream['url'], site_origin)
            break
        except FETCH_ERRORS as exc:
            last_err = str(exc)

    if not m3u8_url:
        return {'success': False, 'error': last_err}

    proxy_url = _start_proxy(m3u8_url, embed_origin)
    if not proxy_url:
        return {'success': False, 'error': 'Failed to start local HLS proxy'}

    out: dict[str, object] = {'success': True, 'url': proxy_url}
    if item.get('name'):
        out['name'] = item['name']
    return out


def cli(url: str) -> dict[str, object]:
    return run_with_deadline(lambda: resolve_timstreams(url), 25.0, 'TimStreams')


def main() -> None:
    if len(sys.argv) >= 4 and sys.argv[1] == '--proxy':
        run_proxy(int(sys.argv[2]), sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else '')
        return
    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'No URL provided'}))
        return
    print(json.dumps(cli(sys.argv[1])))


if __name__ == '__main__':
    main()
