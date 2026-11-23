import html as html_lib
import io
import json
import os
import re
import sys
import urllib.request
from urllib.parse import quote, unquote, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if isinstance(sys.stdout, io.TextIOWrapper):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

# >>> JD-SYNC: bunkr (generated from decrypter/BunkrAlbum.java; run helpers/jd_sync.py --apply)
MAIN_BUNKR_DOMAIN = 'bunkr.si'
BUNKR_ALBUM_DOMAINS = {
    'bunkr.ac',
    'bunkr.ax',
    'bunkr.black',
    'bunkr.cat',
    'bunkr.ci',
    'bunkr.cr',
    'bunkr.cx',
    'bunkr.es',
    'bunkr.fi',
    'bunkr.is',
    'bunkr.la',
    'bunkr.media',
    'bunkr.ph',
    'bunkr.pk',
    'bunkr.ps',
    'bunkr.red',
    'bunkr.ru',
    'bunkr.se',
    'bunkr.si',
    'bunkr.site',
    'bunkr.sk',
    'bunkr.su',
    'bunkr.ws',
    'bunkrr.ru',
    'bunkrr.su',
    'bunkrrr.org',
}
DEAD_BUNKR_DOMAINS = {
    'bunkr.black',
    'bunkr.is',
    'bunkr.la',
    'bunkr.ru',
    'bunkr.se',
    'bunkr.su',
    'bunkrr.su',
}
# <<< JD-SYNC: bunkr
MAINTENANCE_PATTERNS = (
    '/maintenance-vid.mp4',
    '/v/maintenance-kek-bunkr.webm',
    '/maintenance.mp4',
    '/maint.mp4'
)

ARCHIVE_EXTS = {
    '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.zst', '.lz', '.lzma',
    '.tgz', '.tbz', '.tbz2', '.txz', '.tzst', '.cab', '.iso', '.ace', '.arj',
    '.lzh', '.lha', '.rev', '.par', '.par2',
}
SPLIT_ARCHIVE_RE = re.compile(
    r'\.(?:r\d{2,3}|z\d{2,3}|(?:7z|zip|rar)\.\d{3}|part\d+\.rar|\d{3})$',
    re.IGNORECASE,
)


def is_archive_name(value):
    text = str(value or '').strip()
    if not text:
        return False
    lower = unquote(text.split('?', 1)[0].split('#', 1)[0]).lower()
    _, ext = os.path.splitext(lower)
    return ext in ARCHIVE_EXTS or bool(SPLIT_ARCHIVE_RE.search(lower))

def _fetch_page(url, ua):
    req = urllib.request.Request(url, headers={'User-Agent': ua})
    with urllib.request.urlopen(req, timeout=12) as resp:
        return resp.read().decode('utf-8', errors='ignore'), resp.geturl()


def is_maintenance_url(url):
    if not url:
        return False
    lower = url.lower()
    return any( lower.endswith(p) or (p + '?') in lower for p in MAINTENANCE_PATTERNS )

def rewrite_dead_bunkr_domain(url):
    parsed = urlparse(url)
    host = parsed.netloc.lower()
    bare_host = re.sub(r'^www\.', '', host)
    # Do not rewrite get.bunkrr.su or dl.bunkrr.su nextStep endpoints
    if bare_host in DEAD_BUNKR_DOMAINS and not host.startswith(('get.', 'dl.')):
        new_netloc = MAIN_BUNKR_DOMAIN
        return parsed._replace(netloc=new_netloc).geturl()
    return url

def encode_path_filename(path):
    last_slash = path.rfind('/')
    if last_slash == -1:
        return quote(path)
    prefix = path[:last_slash + 1]
    fname = path[last_slash + 1:]
    return prefix + quote(fname, safe='')

def resolve_bunkr(url):
    ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
    url = rewrite_dead_bunkr_domain(url)

    try:
        html, final_url = _fetch_page(url, ua)
    except Exception as e:
        # Mirror domains that no longer redirect: retry once on the canonical main domain.
        main_url = urlparse(url)._replace(netloc=MAIN_BUNKR_DOMAIN).geturl()
        try:
            html, final_url = _fetch_page(main_url, ua)
        except Exception as retry_err:
            return {'success': False, 'error': f'Failed to fetch Bunkr page: {e} (main-domain retry via {MAIN_BUNKR_DOMAIN} failed: {retry_err})'}

    # Extract clean filename (Bunkr.java lines 195-210)
    name = None
    for pat in (
        r'<!--\s*Debug:\s*Original=([^,\r\n]+)',
        r'<h1[^>]*class=["\'][^"\']*text-subs[^"\']*["\'][^>]*>([^<]+)</h1>',
        r'<h1[^>]*>([^<]+)</h1>',
        r'<title>([^<]+)</title>'
    ):
        m = re.search(pat, html, re.DOTALL)
        if m:
            candidate = html_lib.unescape(m.group(1)).strip()
            candidate = re.sub(r'(?i)\s*\|\s*Bunkr.*$', '', candidate).strip()
            if candidate and candidate.lower() not in ('bunkr', 'file'):
                name = candidate
                break

    if is_archive_name(name):
        return {'success': False, 'error': f'Skipping compressed archive: {name}'}

    # Path 1: jsCDN & signUrl (Bunkr.java lines 726-760)
    cdn_m = re.search(r'(?:var|const|let)\s+jsCDN\s*=\s*["\']([^"\']+)["\']', html)
    sign_m = re.search(r'(?:var|const|let)\s+signUrl\s*=\s*["\']([^"\']+)["\']', html)
    if cdn_m and sign_m:
        cdn = cdn_m.group(1).replace(r'\/', '/')
        sign = sign_m.group(1).replace(r'\/', '/')
        if is_maintenance_url(cdn):
            return {'success': False, 'error': 'Bunkr CDN node is currently under maintenance'}
        parsed_cdn = urlparse(cdn)
        try:
            sign_req = urllib.request.Request(
                f'{sign}?path={quote(parsed_cdn.path, safe="")}',
                headers={'User-Agent': ua, 'Referer': final_url}
            )
            with urllib.request.urlopen(sign_req, timeout=10) as s_resp:
                token_data = json.loads(s_resp.read().decode('utf-8'))
                if 'token' in token_data and 'ex' in token_data:
                    signed_url = f'{cdn}?token={token_data["token"]}&ex={token_data["ex"]}'
                    if name:
                        signed_url += f'&n={quote(name, safe="")}'
                    if is_archive_name(name) or is_archive_name(parsed_cdn.path):
                        return {'success': False, 'error': f'Skipping compressed archive: {name or signed_url}'}
                    return {
                        'success': True,
                        'url': signed_url,
                        'name': name
                    }
        except Exception:
            pass

    # Path 2: Two-hop nextStepURL -> /api/_001_v2 (Bunkr.java lines 622-725)
    step_html = html
    step_url = final_url
    direct_file_m = re.search(r'/file/(\d+)', final_url)
    if not direct_file_m and not re.search(r'data-id=["\'](\d+)["\']', step_html):
        next_step_m = re.search(r'(https?://(?:get|dl)\.[^/"\'<>]+/file/\d+)', step_html)
        if next_step_m:
            next_step_url = next_step_m.group(1)
            try:
                ns_req = urllib.request.Request(
                    next_step_url,
                    headers={'User-Agent': ua, 'Referer': final_url}
                )
                with urllib.request.urlopen(ns_req, timeout=12) as ns_resp:
                    step_html = ns_resp.read().decode('utf-8', errors='ignore')
                    step_url = ns_resp.geturl()
            except Exception:
                pass

    internal_id_m = re.search(r'data-id=["\'](\d+)["\']', step_html) or re.search(r'/file/(\d+)', step_url)
    sign_service_m = re.search(r'(?:var|const|let)\s+SIGN_SERVICE_URL\s*=\s*[\'"](https?:[^\'"]+)', step_html)
    if internal_id_m and sign_service_m:
        file_id = internal_id_m.group(1)
        sign_service = sign_service_m.group(1).replace(r'\/', '/')
        parsed_step = urlparse(step_url)
        api_url = f'{parsed_step.scheme}://{parsed_step.netloc}/api/_001_v2'
        try:
            api_req = urllib.request.Request(
                api_url,
                data=json.dumps({'id': file_id}).encode('utf-8'),
                headers={
                    'User-Agent': ua,
                    'Content-Type': 'application/json',
                    'Referer': step_url,
                    'Origin': f'{parsed_step.scheme}://{parsed_step.netloc}'
                }
            )
            with urllib.request.urlopen(api_req, timeout=10) as a_resp:
                api_data = json.loads(a_resp.read().decode('utf-8'))
                mediafiles = api_data.get('mediafiles')
                path = api_data.get('path')
                if mediafiles and path:
                    url_encoded_path = encode_path_filename(path)
                    if not name:
                        name = path.rsplit('/', 1)[-1]
                    sign_req = urllib.request.Request(
                        f'{sign_service}?path={quote(path, safe="")}',
                        headers={'User-Agent': ua, 'Referer': step_url}
                    )
                    with urllib.request.urlopen(sign_req, timeout=10) as s_resp:
                        t_data = json.loads(s_resp.read().decode('utf-8'))
                        signed_url = f'{mediafiles}{url_encoded_path}?token={t_data["token"]}&ex={t_data["ex"]}'
                        if name:
                            signed_url += f'&n={quote(name, safe="")}'
                        if is_maintenance_url(signed_url):
                            return {'success': False, 'error': 'Bunkr CDN node is currently under maintenance'}
                        if is_archive_name(name) or is_archive_name(urlparse(signed_url).path):
                            return {'success': False, 'error': f'Skipping compressed archive: {name or signed_url}'}
                        return {
                            'success': True,
                            'url': signed_url,
                            'name': name
                        }
        except Exception:
            pass

    # Path 3: Direct <source src="..."> tag fallback
    src_m = re.search(r'<source[^>]+src=["\'](https?://[^"\']+)["\']', html, re.IGNORECASE)
    if src_m:
        direct_url = html_lib.unescape(src_m.group(1))
        if is_maintenance_url(direct_url):
            return {'success': False, 'error': 'Bunkr CDN node is currently under maintenance'}
        if is_archive_name(name) or is_archive_name(urlparse(direct_url).path):
            return {'success': False, 'error': f'Skipping compressed archive: {name or direct_url}'}
        return {
            'success': True,
            'url': direct_url,
            'name': name
        }

    return {'success': False, 'error': 'Could not extract Bunkr media stream'}

def cli(target):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve_bunkr(target), 30, 'Bunkr resolver')


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else 'https://bunkr.si/f/5hSMi7GLvkgPh'
    print(json.dumps(cli(target)))
