import html as html_lib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'


def _fetch(url: str, referer: str | None = None, origin: str | None = None, timeout: float = 20.0) -> tuple[int, str]:
    headers = {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
    }
    if referer:
        headers['Referer'] = referer
    if origin:
        headers['Origin'] = origin
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = resp.read().decode('utf-8', 'replace')
        return resp.status, body


def _resolve_mydaddy_page(mydaddy_url: str, referer: str = 'https://hqporner.com/', title: str | None = None) -> dict:
    """Resolve a mydaddy.cc/video/<id> page into a direct MP4 stream URL.

    Mirrors MydaddyCc.java (JD svn trunk revision 51213):
    1. Fetch landing page with Referer (and Origin if blocked).
    2. Extract <source src="..."> elements (both from inline script do_pl() or raw tags).
    3. Apply legacy cat/mouse variable deobfuscation if present.
    4. Pick the highest quality stream URL and ensure https: scheme.
    """
    try:
        status, body = _fetch(mydaddy_url, referer=referer, origin=referer.rstrip('/'))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {'success': False, 'error': 'Video not found (HTTP 404)'}
        return {'success': False, 'error': f'HTTP Error {e.code}: {e.reason}'}
    except Exception as e:
        return {'success': False, 'error': f'Failed to fetch embed page: {e}'}

    if status == 404 or len(body) < 300:
        return {'success': False, 'error': 'Video not found or empty page'}

    # Domain blocked check (MydaddyCc.java lines 112-120)
    if re.search(r'>\s*This domain has been blocked\s*<', body):
        try:
            status, body = _fetch(mydaddy_url, referer=referer, origin=f'https://{urlparse(referer).netloc}')
        except Exception as e:
            return {'success': False, 'error': f'Domain blocked recovery failed: {e}'}

    # Cat/mouse variable deobfuscation (MydaddyCc.java lines 125-132)
    cat_mouse_vars = re.search(r'"nrpuv"\s*,\s*([a-z0-9]+)\s*\+\s*"pubs/"\s*\+\s*([a-z0-9]+)', body)
    server_real = None
    internal_videoid_real = None
    if cat_mouse_vars:
        v1, v2 = cat_mouse_vars.group(1), cat_mouse_vars.group(2)
        m1 = re.search(re.escape(v1) + r'="([^"]+)"', body)
        m2 = re.search(re.escape(v2) + r'="([^"]+)"', body)
        if m1 and m2:
            server_real = m1.group(1)
            internal_videoid_real = m2.group(1)

    # Extract all video source tags (handles both standard HTML and JS escaped string forms)
    # e.g., <source src="//s8.bigcdn.cc/pubs/.../1080.mp4" title="1080p Full HD" type="video/mp4" />
    quality_map: dict[int, str] = {}
    sources = re.findall(r'<source\b[^>]*?src=["\']([^"\']*?(\d+)\.mp4)["\']', body, re.IGNORECASE)
    for raw_url, q_str in sources:
        # Normalize escaped slashes (\/) from JS strings
        url = raw_url.replace(r'\/', '/')
        if server_real and internal_videoid_real and 'nrpuv' in url:
            new_str = server_real.rstrip('/') + '/pubs/' + internal_videoid_real.strip('/') + '/'
            url = url.replace('nrpuv', new_str)
        if url.startswith('//'):
            url = 'https:' + url
        try:
            q = int(q_str)
            quality_map[q] = url
        except ValueError:
            continue

    # Fallback: scan any *.mp4 URLs containing quality numbers (e.g. download links in noscript/fallback)
    if not quality_map:
        for raw_url, q_str in re.findall(r'["\'](//[^"\']+/(\d+)\.mp4)["\']', body, re.IGNORECASE):
            url = ('https:' + raw_url).replace(r'\/', '/')
            try:
                quality_map[int(q_str)] = url
            except ValueError:
                continue

    if not quality_map:
        return {'success': False, 'error': 'No video stream URLs found in embed page'}

    # Pick best quality (MydaddyCc.java handleQualitySelection: highest integer key)
    best_quality = max(quality_map.keys())
    best_url = quality_map[best_quality]

    # Poster thumbnail (if available)
    poster_m = re.search(r'poster=["\'](//[^"\']+)["\']', body)
    poster_url = ('https:' + poster_m.group(1).replace(r'\/', '/')) if poster_m else None

    # Derive name fallback if none supplied
    if not title:
        m_fid = re.search(r'/video/([a-z0-9]+)', mydaddy_url, re.IGNORECASE)
        title = m_fid.group(1) if m_fid else 'video'

    return {
        'success': True,
        'url': best_url,
        'name': f'{title} [{best_quality}p]',
        'quality': best_quality,
        'qualities': sorted(quality_map.keys()),
        'poster': poster_url,
        'referer': mydaddy_url,
    }


def resolve(url: str) -> dict:
    """Entry point: resolves an hqporner.com or mydaddy.cc URL into a direct stream URL."""
    url = url.strip()

    # Case A: direct mydaddy.cc URL
    # e.g., https://mydaddy.cc/video/ab8d64834d9fad5cca
    if re.search(r'https?://(?:www\.)?mydaddy\.cc/video/[a-z0-9]+', url, re.IGNORECASE):
        return _resolve_mydaddy_page(url, referer='https://hqporner.com/')

    # Case B: hqporner.com or hqpornerpro.com page URL
    # Mirrors HqpornerCom.java lines 44-93
    if re.search(r'https?://(?:\w+\.)?hqporner(?:pro)?\.com/', url, re.IGNORECASE):
        try:
            _, html = _fetch(url, referer='https://hqporner.com/')
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return {'success': False, 'error': 'HQPorner page not found (HTTP 404)'}
            return {'success': False, 'error': f'HTTP Error {e.code}: {e.reason}'}
        except Exception as e:
            return {'success': False, 'error': f'Failed to fetch HQPorner page: {e}'}

        # 1. Title extraction (HqpornerCom.java lines 48-69)
        title = None
        h1_m = re.search(r'<h1 class="main\-h1"[^>]*>\s*?([^<>"]+)</h1>', html)
        if h1_m:
            title = h1_m.group(1)
        else:
            url_m = re.search(r'/hdporn/\d+\-([^/]+)\.html', url)
            if url_m:
                title = url_m.group(1).replace('-', ' ')

        if title:
            title = html_lib.unescape(title).strip()
        else:
            title = 'HQPorner Video'

        # 2. Actress name extraction (HqpornerCom.java lines 50-58)
        actresses = re.findall(r'/actress/[^"]+"[^>]+>([^<>"]+)</a>', html)
        if actresses:
            actress_str = ', '.join(dict.fromkeys(actresses))
            if actress_str and actress_str not in title:
                title = f'{actress_str} - {title}'

        # 3. Embed URL extraction (HqpornerCom.java lines 73-86 & PornEmbedParser.java)
        # Check for mydaddy.cc embeds in iframes or AJAX parameters
        mydaddy_m = re.search(r'(?:https?:)?//(?:www\.)?mydaddy\.cc/video/([a-z0-9]+)', html, re.IGNORECASE)
        if mydaddy_m:
            embed_url = f'https://mydaddy.cc/video/{mydaddy_m.group(1)}'
            return _resolve_mydaddy_page(embed_url, referer=url, title=title)

        # 4. Self-hosted embed fallback (HqpornerCom.java lines 87-118)
        self_embed_m = re.search(r'["\'](/player/video\.php\?id=[a-f0-9]+)["\']', html, re.IGNORECASE)
        if self_embed_m:
            player_url = urllib.parse.urljoin(url, self_embed_m.group(1))
            try:
                _, p_html = _fetch(player_url, referer=url)
                direct_urls = re.findall(r"data-fluid-hd[^>]*src='(https?://[^<>'\"\s]+\d+\.mp4)'", p_html, re.IGNORECASE)
                if direct_urls:
                    best_u = None
                    max_w = -1
                    for u in direct_urls:
                        wm = re.search(r'(\d+)\.mp4', u)
                        w = int(wm.group(1)) if wm else 0
                        if w > max_w:
                            max_w = w
                            best_u = u
                    if best_u:
                        return {
                            'success': True,
                            'url': best_u,
                            'name': f'{title} [{max_w}p]' if max_w > 0 else title,
                            'quality': max_w,
                            'referer': player_url,
                        }
            except Exception:
                pass

        return {'success': False, 'error': 'No supported mydaddy.cc or self-hosted video embed found on page'}

    return {'success': False, 'error': f'Unsupported URL for mydaddy/hqporner resolver: {url}'}


def cli(target: str) -> dict:
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve(target), 30.0, 'Mydaddy/HQPorner resolver')


def main(argv: list[str] | None = None) -> None:
    target = sys.argv[1] if len(sys.argv) > 1 else 'https://mydaddy.cc/video/ab8d64834d9fad5cca'
    print(json.dumps(cli(target)))


if __name__ == '__main__':
    main()