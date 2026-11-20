import html as html_lib
import json
import os
import re
import sys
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

# >>> JD-SYNC: saint (generated from hoster/SaintTo.java; run helpers/jd_sync.py --apply)
SUPPORTED_DOMAINS = {
    'saint.to',
    'saint2.cr',
    'saint2.su',
    'turbo.cr',
    'turbovid.cr',
}
# <<< JD-SYNC: saint

def extract_domain_and_id(url):
    parsed = urllib.parse.urlparse(url)
    domain = parsed.netloc.lower()
    domain = domain.removeprefix('www.')

    # Match /v/<id>, /d/<id>, /e/<id>, /embed/<id>, /api/download.php?file=<id> (SaintTo.java lines 71-75)
    file_id = None
    for pat in (
        r'/(?:v|d|e|embed)/([A-Za-z0-9\-_]+)',
        r'/api/download\.php\?file=([a-zA-Z0-9_/\+\=\-%]+)'
    ):
        m = re.search(pat, parsed.path + ('?' + parsed.query if parsed.query else ''), re.IGNORECASE)
        if m:
            file_id = m.group(1)
            break

    return domain, file_id

def resolve_turbocr(url):
    domain, file_id = extract_domain_and_id(url)
    if not file_id:
        return {'success': False, 'error': f'Could not extract file ID from URL: {url}'}
    substituted_from = None
    if domain not in SUPPORTED_DOMAINS:
        # JD rewriteHost() maps every unsupported SaintTo-family host onto the main domain;
        # keep that behaviour but report it so a dead mirror is visible in the player log.
        substituted_from = domain
        domain = 'turbo.cr'

    # 1. Primary method: /api/sign?v=<id> (SaintTo.java lines 253-267)
    api_url = f'https://{domain}/api/sign?v={urllib.parse.quote(file_id)}'
    req = urllib.request.Request(
        api_url,
        headers={
            'User-Agent': USER_AGENT,
            'Referer': f'https://{domain}/embed/{file_id}',
            'Accept': 'application/json, text/plain, */*'
        }
    )

    try:
        with urllib.request.urlopen(req, timeout=7) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            if data.get('success') and data.get('url'):
                stream_url = data.get('url')
                filename = data.get('filename') or data.get('original_filename') or f'{file_id}.mp4'
                return {
                    'success': True,
                    'url': stream_url,
                    'name': filename,
                    'file_id': file_id,
                    'domain': domain
                }
    except Exception:
        pass

    # 2. Fallback: Scrape HTML for <source src="...">, <video src="...">, or <a href="...">Download Video (SaintTo.java lines 246-250)
    # Prioritize the original request type if it was /v/, /d/, or /embed/
    page_urls = [f'https://{domain}/v/{file_id}', f'https://{domain}/d/{file_id}', f'https://{domain}/embed/{file_id}']
    if '/d/' in url:
        page_urls = [f'https://{domain}/d/{file_id}', f'https://{domain}/v/{file_id}', f'https://{domain}/embed/{file_id}']
    elif '/embed/' in url or '/e/' in url:
        page_urls = [f'https://{domain}/embed/{file_id}', f'https://{domain}/v/{file_id}', f'https://{domain}/d/{file_id}']

    for p_url in page_urls:
        try:
            p_req = urllib.request.Request(p_url, headers={'User-Agent': USER_AGENT, 'Referer': f'https://{domain}/'})
            with urllib.request.urlopen(p_req, timeout=5) as p_resp:
                html = p_resp.read().decode('utf-8', errors='ignore')

            # Extract filename
            name_m = re.search(r'id=["\'](?:videoTitle|fileName)["\'][^>]*>([^<]+)<', html) or re.search(r'<title>([^<]+)</title>', html)
            filename = html_lib.unescape(name_m.group(1)).split('—')[0].split('|')[0].strip() if name_m else f'{file_id}.mp4'

            # Extract stream source with flexible attribute ordering and <video> tag support
            src_m = re.search(r'<(?:source|video)[^>]*\s+src=["\'](https?://[^"\']+)["\']', html, re.IGNORECASE)
            if not src_m:
                src_m = re.search(r'<a[^>]*\s+href=["\'](https?://[^"\']+)["\'][^>]*>\s*Download', html, re.IGNORECASE)
            if src_m:
                stream_url = html_lib.unescape(src_m.group(1))
                return {
                    'success': True,
                    'url': stream_url,
                    'name': filename,
                    'file_id': file_id,
                    'domain': domain
                }
        except Exception:
            continue

    note = f' ({substituted_from} is not a JDownloader-supported host, tried {domain})' if substituted_from else ''
    return {'success': False, 'error': f'Failed to resolve media stream for turbo.cr ID {file_id}{note}'}

def main():
    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'No URL provided'}))
        sys.exit(1)

    url = sys.argv[1].strip()
    result = run_with_deadline(lambda: resolve_turbocr(url), 30, 'Turbo.cr resolver')
    print(json.dumps(result))

if __name__ == '__main__':
    main()
