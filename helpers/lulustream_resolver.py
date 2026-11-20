"""LuluStream resolver for mpv - port of JDownloader hoster/LulustreamCom.java.

The plugin itself only overrides XFileSharingProBasic (LulustreamCom.java:36-250); the
stream maths live in the superclass. The order below is the one the plugin forces:

1. Any input form (``/d/<id>``, ``/e/<id>``, ``/embed-<id>``, bare ``/<id>``) is rewritten
   to the official video download page ``/d/<id>`` (LulustreamCom.java:182-190). The bare
   page hands out an HLS token that the CDN rejects (HTTP 403); only the ``/d/`` page mints
   one that plays, which is why the plugin insists on this URL type.
2. That page carries the player setup as an ``eval(function(p,a,c,k,e,d){...})`` packer
   block; unpack it, then read ``sources:[{file:"..."}]`` (XFileSharingProBasic.java:3940).
3. The file is an AES-128 HLS master playlist, so mpv/ffmpeg needs a browser User-Agent
   against the CDN - the Lua hook sets it. LulustreamCom.getDllink (:226-237) drops the
   ``.m3u8`` because JD cannot download AES HLS; for playback this is exactly what we keep.

Names come from ``<h1 class="h5">`` then ``og:title`` then ``<title>``
(LulustreamCom.scanInfo, :169-180); the ``- Lulustream.mp4`` suffix is stripped.
"""

import html as html_lib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

MAIN_DOMAIN = 'lulustream.com'

# LulustreamCom.getPluginDomains(); dead entries are in getDeadDomains() below
# >>> JD-SYNC: lulustream (generated from hoster/LulustreamCom.java; run helpers/jd_sync.py --apply)
SUPPORTED_DOMAINS = {
    'cdn1.site',
    'lulu.st',
    'lulu0.ovh',
    'lulust.com',
    'lulustream.com',
    'luluvdo.com',
    'luluvdoo.com',
    'luluvid.com',
    'luluvido.com',
    'tnmr.org',
}
DEAD_DOMAINS = {
    'luluvdo.com',
    'tnmr.org',
}
# <<< JD-SYNC: lulustream

# LulustreamCom.getAnnotationPatternPartLulustream (:77-79), most specific first
_ID_PATTERNS = (
    re.compile(r'/(?:d|e)/([A-Za-z0-9]+)'),
    re.compile(r'/embed[-/]([a-z0-9]{12})'),
    re.compile(r'/([a-z0-9]{12})(?:/[^/]*)?/?$'),
)

# XFileSharingProBasic.java:3940 - sources[] first, then any bare file: entry
_STREAM_PATTERNS = (
    re.compile(r'sources\s*:\s*\[\s*\{[^}]*?file\s*:\s*["\']([^"\']+)["\']', re.IGNORECASE),
    re.compile(r'file\s*:\s*["\'](https?://[^"\']+?\.(?:mp4|flv|m3u8)[^"\']*)["\']', re.IGNORECASE),
)

_OFFLINE = re.compile(
    r'>\s*Oops! Page Not Found|>\s*Sorry, the page you\'re looking for doesn\'t exist'
    r'|>\s*File is no longer available|>\s*No such file|>\s*File Not Found',
    re.IGNORECASE,
)


def _fetch(url, referer=None, timeout=20.0):
    # No Accept-Language on purpose: when that header is present the site mints an HLS
    # token the CDN answers 403 to, every time (checked against curl and urllib, with and
    # without cookies). Everything else - Referer, Accept, UA - leaves the token valid.
    headers = {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    }
    if referer:
        headers['Referer'] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read().decode('utf-8', 'replace'), resp.geturl()


def _http_error(exc):
    if exc.code == 404:
        return {'success': False, 'error': 'Video not found (HTTP 404)'}
    if exc.code in (403, 429):
        return {'success': False, 'error': f'HTTP {exc.code}: host is blocking the resolver (Cloudflare/WAF?)'}
    return {'success': False, 'error': f'HTTP Error {exc.code}: {exc.reason}'}


def unpack(body):
    """Decode every ``eval(function(p,a,c,k,e,d){...})`` block on the page.

    Same substitution XFileSharingProBasic applies: walk the word list backwards, each
    number written in base *a* is replaced by its dictionary word.
    """
    marker = 'eval(function(p,a,c,k,e,d)'
    out, pos = [], 0
    while True:
        start = body.find(marker, pos)
        if start < 0:
            return out
        payload_start = body.find("}('", start)
        payload_end = body.find("'.split('|')))", payload_start)
        if payload_start < 0 or payload_end < 0:
            return out
        pos = payload_end + 1
        match = re.match(r"(.*)',(\d+),(\d+),'(.*)$", body[payload_start + 2:payload_end], re.DOTALL)
        if not match:
            continue
        packed, words = match.group(1), match.group(4).split('|')
        base = int(match.group(2))

        def replace(token, base=base, words=words):
            raw = token.group(0)
            try:
                index = int(raw, base)
            except ValueError:
                return raw
            return words[index] if index < len(words) and words[index] else raw

        out.append(re.sub(r'\b[0-9a-z]+\b', replace, packed))


def _extract_name(body, file_id):
    patterns = (
        r'<h1 class="h5">\s*([^<]+?)\s*</h1>',
        r'<meta[^>]+(?:property|name)=["\']og:title["\'][^>]*content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\']og:title["\']',
        r'<title>\s*([^<>]+?)\s*</title>',
    )
    for pattern in patterns:
        match = re.search(pattern, body, re.IGNORECASE)
        if match:
            name = html_lib.unescape(match.group(1)).strip()
            name = re.sub(r'(?i)\s*-\s*LuluStream(?:\.(?:mp4|m3u8))?\s*$', '', name)
            name = re.sub(r'(?i)\.(?:mp4|m3u8)$', '', name)
            if name and name.lower() != 'lulustream':
                return name
    return file_id


def _parse(url):
    """Return (host, file_id) or raise ValueError for an unsupported URL."""
    match = re.match(r'https?://([^/]+)(/.*)?$', url, re.IGNORECASE)
    if not match:
        raise ValueError(f'Unsupported URL for LuluStream resolver: {url}')
    host = match.group(1).lower().split(':')[0]
    host = host.removeprefix('www.')
    path = match.group(2) or '/'
    for pattern in _ID_PATTERNS:
        found = pattern.search(path)
        if found:
            return host, found.group(1)
    raise ValueError(f'No file id in {url} (expected /d/<id>, /e/<id>, /embed-<id> or /<12 chars>)')


def _stream_url(body):
    """First usable stream in the (already unpacked) player setup, mp4 before m3u8."""
    found = []
    for pattern in _STREAM_PATTERNS:
        found.extend(pattern.findall(body))
    candidates = []
    for candidate in found:
        if candidate.startswith('//'):
            candidate = 'https:' + candidate
        if candidate.startswith('http'):
            candidates.append(candidate)
    mp4 = [u for u in candidates if '.mp4' in u.lower()]
    hls = [u for u in candidates if '.m3u8' in u.lower()]
    if mp4:
        return mp4[0], 'mp4'
    if hls:
        return hls[0], 'hls'
    return None, None


def _video_page(host, file_id, referer):
    """GET ``/d/<id>``; a mirror that cannot be reached is retried on MAIN_DOMAIN."""
    page_url = f'https://{host}/d/{file_id}'
    try:
        return _fetch(page_url, referer=referer)
    except urllib.error.HTTPError as exc:
        # 404/403/429 are answers, not a dead mirror - only retry when the host itself is
        # unreachable (lulust.com/luluvdoo.com are NXDOMAIN, lulu.st sinks to 0.0.0.0).
        if exc.code in (404, 403, 429) or host == MAIN_DOMAIN:
            raise
    except Exception:
        if host == MAIN_DOMAIN:
            raise
    return _fetch(f'https://{MAIN_DOMAIN}/d/{file_id}', referer=referer)


def resolve(url):
    url = url.strip()
    try:
        host, file_id = _parse(url)
    except ValueError as exc:
        return {'success': False, 'error': str(exc)}

    if host not in SUPPORTED_DOMAINS:
        return {'success': False, 'error': f'Host {host} is not a known LuluStream domain'}
    if host in DEAD_DOMAINS:
        host = MAIN_DOMAIN

    try:
        _, body, page_url = _video_page(host, file_id, url)
    except urllib.error.HTTPError as exc:
        return _http_error(exc)
    except Exception as exc:
        return {'success': False, 'error': f'Failed to fetch {url}: {exc}'}

    if _OFFLINE.search(body):
        return {'success': False, 'error': 'Video not found (page is an offline stub)'}

    name = _extract_name(body, file_id)
    stream, kind = _stream_url('\n'.join(unpack(body)) or body)

    if not stream:
        # Some alternates still serve the player on the bare page instead of /d/.
        try:
            _, page2, page2_url = _fetch(url, referer=url)
            stream, kind = _stream_url('\n'.join(unpack(page2)) or page2)
            if stream:
                page_url = page2_url
                name = name if name != file_id else _extract_name(page2, file_id)
        except Exception:
            pass

    if not stream:
        return {'success': False, 'error': 'No stream found on the /d/ page (plugin defect or new layout)'}

    if kind == 'mp4' and not name.lower().endswith('.mp4'):
        name += '.mp4'

    return {
        'success': True,
        'url': stream,
        'name': name,
        'kind': kind,
        'referer': page_url,
        'host': host,
        'id': file_id,
    }


def cli(target):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve(target), 30.0, 'LuluStream resolver')


def main(argv=None):
    target = sys.argv[1] if len(sys.argv) > 1 else 'https://lulustream.com/wx293snjzo8f'
    print(json.dumps(cli(target)))


if __name__ == '__main__':
    main()