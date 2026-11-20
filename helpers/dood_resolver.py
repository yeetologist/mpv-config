"""DoodStream resolver for mpv - port of JDownloader hoster/DoodstreamCom.java.

Algorithm, in the same order as the plugin:

1. /d/<id> landing page -> ``<iframe src="/e/<id>">`` (DoodstreamCom.java:515-528).
   The #poopiframe clone fallback uses /playr.php?id=<id> (lines 518-521).
2. Embed page -> ``'/pass_md5/<hash>/<token>'`` and ``&token=<token>`` (lines 548-556).
3. GET pass_md5 with ``X-Requested-With: XMLHttpRequest`` and the embed page as
   Referer; the response body is the CDN base URL (lines 557-561).
4. ``dllink = base + '?token=' + token + '&expiry=' + <epoch ms>`` (line 562).

Names come from og:title / videoInfo / <title> (lines 464-497); when those are
absent the ``/cptr/`` JSON is decoded with the doodExe() substitution cipher
(lines 414-430, 443-463). Captcha walls are reported, never bypassed.
"""

import html as html_lib
import http.cookiejar
import json
import os
import re
import sys
import time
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

# One session cookie jar is enough: anonymous playback needs no login.
# >>> JD-SYNC: dood (generated from hoster/DoodstreamCom.java; run helpers/jd_sync.py --apply)
SUPPORTED_DOMAINS = {
    'all3do.com',
    'd-s.io',
    'd0000d.com',
    'd000d.com',
    'd0o0d.com',
    'do0od.com',
    'do7go.com',
    'dood.cx',
    'dood.la',
    'dood.li',
    'dood.one',
    'dood.pm',
    'dood.re',
    'dood.sh',
    'dood.so',
    'dood.tech',
    'dood.to',
    'dood.watch',
    'dood.wf',
    'dood.work',
    'dood.ws',
    'dood.yt',
    'doodapi.com',
    'doods.pro',
    'doodstream.co',
    'doodstream.com',
    'dooodster.com',
    'dooood.com',
    'doply.net',
    'ds2play.com',
    'ds2video.com',
    'dsvplay.com',
    'myvidplay.com',
    'playmogo.com',
    'vide0.net',
    'vidply.com',
    'vvide0.com',
}
# <<< JD-SYNC: dood

_OPENER = urllib.request.build_opener(
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
)


def _fetch(url, referer=None, extra_headers=None, timeout=20.0):
    headers = {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
    }
    if referer:
        headers['Referer'] = referer
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers)
    with _OPENER.open(req, timeout=timeout) as resp:
        body = resp.read().decode('utf-8', 'replace')
        return resp.status, body, resp.geturl()


def _http_error(exc):
    if exc.code == 404:
        return {'success': False, 'error': 'Video not found (HTTP 404)'}
    if exc.code in (403, 429):
        return {'success': False, 'error': f'HTTP {exc.code}: host is blocking the resolver (Cloudflare/WAF?)'}
    return {'success': False, 'error': f'HTTP Error {exc.code}: {exc.reason}'}


def dood_exe(crp, crs):
    """Decode the doodExe() string from DoodstreamCom.doodExe (lines 414-430).

    crp is sorted; each character of crs is replaced by the character at its
    position in crp. The '+.'-family escapes then rebuild punctuation and a
    literal '+' becomes a space.
    """
    if not crp or not crs:
        return None
    if crp == 'N_crp':
        return crs
    base = ''.join(sorted(crp))
    out = []
    for ch in crs:
        idx = crp.find(ch)
        if idx < 0:
            continue
        out.append(base[idx])
    text = ''.join(out)
    return (text
            .replace('+.+', '(')
            .replace('+..+', ')')
            .replace('+-+', '[')
            .replace('+--+', ']')
            .replace('+', ' '))


def _extract_name(body):
    patterns = (
        r'<meta[^>]+name=["\']og:title["\'][^>]*content=["\']([^"\']*)["\']',
        r'<meta[^>]+content=["\']([^"\']*)["\'][^>]*name=["\']og:title["\']',
        r'videoInfo\s*:\s*\{\s*title\s*:\s*"([^"]*)"',
        r'<title>\s*([^<>"]*?)\s*</title>',
    )
    for pattern in patterns:
        match = re.search(pattern, body, re.IGNORECASE)
        if match:
            name = html_lib.unescape(match.group(1)).strip()
            name = re.sub(r'(?i)\s*-\s*DoodStream(?:\.com)?\s*$', '', name)
            name = re.sub(r'(?i)\s*-\s*PoopHD$', '', name)
            if name:
                return name
    return None


def _cptr_name_and_size(body, page_url):
    """Filename/filesize from /cptr/ JSON (DoodstreamCom.java:443-463)."""
    match = re.search(r"'(/cptr/[^<>\"']+)'", body)
    if not match:
        return None, None
    try:
        _, payload, _ = _fetch(urllib.parse.urljoin(page_url, match.group(1)), referer=page_url)
        data = json.loads(payload)
    except Exception:
        return None, None
    ttl = data.get('ttl') or {}
    siz = data.get('siz') or {}
    name = dood_exe(ttl.get('crp'), ttl.get('crs'))
    size = dood_exe(siz.get('crp'), siz.get('crs'))
    return (name.strip() if name else None), (size.strip() if size else None)


def _is_offline_embed(body):
    """DoodstreamCom.isOffline (lines 376-403): a hidden Not Found block plus no player."""
    return bool(re.search(
        r'<h1>\s*Not Found\s*</h1>\s*<p>\s*video you are looking for is not found',
        body, re.IGNORECASE)) and '</video>' not in body


def resolve(url):
    url = url.strip()
    match = re.match(r'https?://([^/]+)/([dDeE])/([A-Za-z0-9]+)', url)
    if not match:
        return {'success': False, 'error': f'Unsupported URL for DoodStream resolver: {url}'}

    host = match.group(1).lower()
    host = host.removeprefix('www.')
    if host not in SUPPORTED_DOMAINS:
        return {'success': False, 'error': f'Host {host} is not a known DoodStream domain'}

    kind = match.group(2).lower()
    file_id = match.group(3)

    try:
        _, body, page_url = _fetch(url)
    except urllib.error.HTTPError as exc:
        return _http_error(exc)
    except Exception as exc:
        return {'success': False, 'error': f'Failed to fetch {url}: {exc}'}

    if re.search(r'<title>\s*Video not found\s*\|\s*DoodStream\s*</title>', body, re.IGNORECASE):
        return {'success': False, 'error': 'Video not found'}

    name = _extract_name(body)
    embed_url = page_url

    if kind == 'd':
        iframe = re.search(r'<iframe[^>]*src=["\']((?:https?:)?//[^"\']*?/e/[A-Za-z0-9]+|/e/[A-Za-z0-9]+)["\']', body, re.IGNORECASE)
        if iframe:
            embed_url = urllib.parse.urljoin(page_url, iframe.group(1))
        elif re.search(r'id=["\']poopiframe["\']', body):
            embed_url = urllib.parse.urljoin(page_url, f'/playr.php?id={file_id}')
        else:
            return {'success': False, 'error': 'No /e/ player iframe on the download page (offline link or unsupported clone)'}

        if embed_url != page_url:
            try:
                _, body, page_url = _fetch(embed_url, referer=url)
            except urllib.error.HTTPError as exc:
                return _http_error(exc)
            except Exception as exc:
                return {'success': False, 'error': f'Failed to fetch embed page: {exc}'}
            name = name or _extract_name(body)

    if not name:
        cptr_name, _size = _cptr_name_and_size(body, page_url)
        name = cptr_name
    if not name:
        name = _extract_name(body)
    if not name:
        name = file_id

    if re.search(r'op=validate&gc_response=', body):
        return {'success': False, 'error': 'Host demands a captcha; open the link in a browser once'}
    if _is_offline_embed(body):
        return {'success': False, 'error': 'Video not found (embed page is a Not Found stub)'}

    pass_md5 = re.search(r"'(/pass_md5/[^<>\"']+)'", body)
    token = re.search(r'&token=([a-z0-9]+)', body)
    if not pass_md5 or not token:
        return {'success': False, 'error': 'pass_md5/token not found on the embed page (plugin defect or new clone layout)'}

    try:
        _, base, _ = _fetch(
            urllib.parse.urljoin(page_url, pass_md5.group(1)),
            referer=embed_url,
            extra_headers={'X-Requested-With': 'XMLHttpRequest'},
        )
    except urllib.error.HTTPError as exc:
        return _http_error(exc)
    except Exception as exc:
        return {'success': False, 'error': f'pass_md5 request failed: {exc}'}

    base = base.strip()
    if not base.startswith('http'):
        return {'success': False, 'error': f'pass_md5 returned an unusable base URL: {base[:80]!r}'}

    separator = '&' if '?' in base else '?'
    dllink = f'{base}{separator}token={token.group(1)}&expiry={int(time.time() * 1000)}'

    if not name.lower().endswith('.mp4'):
        name += '.mp4'

    return {
        'success': True,
        'url': dllink,
        'name': name,
        'referer': embed_url,
        'host': host,
        'id': file_id,
    }


def cli(target):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve(target), 30.0, 'DoodStream resolver')


def main(argv=None):
    target = sys.argv[1] if len(sys.argv) > 1 else 'https://playmogo.com/d/d7sswey2tb6x'
    print(json.dumps(cli(target)))


if __name__ == '__main__':
    main()