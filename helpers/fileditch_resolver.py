import sys
import os
import re
import json
import hashlib
import subprocess
import urllib.request
import urllib.parse
import http.cookiejar
import html as html_lib

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

def has_leading_zero_bits(digest_bytes, need):
    full = need >> 3
    rem = need & 7
    for i in range(full):
        if digest_bytes[i] != 0:
            return False
    if rem != 0:
        mask = (0xFF << (8 - rem)) & 0xFF
        if (digest_bytes[full] & mask) != 0:
            return False
    return True

def solve_proof_of_work(challenge, diff):
    prefix = f'{challenge}:'.encode('ascii')
    max_iterations = 1 << min(diff + 8, 24)
    for nonce in range(max_iterations):
        h = hashlib.sha256(prefix + str(nonce).encode('ascii')).digest()
        if has_leading_zero_bits(h, diff):
            return str(nonce)
    return None

def resolve_fileditch(url):
    if not url:
        return {'success': False, 'error': 'No URL provided'}

    # If already a direct signed CDN stream
    if 'sunscreenisvital.live' in url:
        fname = urllib.parse.unquote(url.split('?')[0].rstrip('/').split('/')[-1])
        return {'success': True, 'url': url, 'name': fname}

    # 1. Lightweight direct extraction (works if cookies cached or no challenge required)
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    opener.addheaders = [
        ('User-Agent', USER_AGENT),
        ('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')
    ]

    page_html = ''
    try:
        with opener.open(url, timeout=8) as resp:
            page_html = resp.read().decode('utf-8', errors='ignore')
            final_url = resp.geturl()

        # Legacy SHA-256 PoW challenge handler if present (FileDitchCom.java)
        for _ in range(3):
            if 'pow_challenge' not in page_html:
                break
            chal_m = re.search(r'name=["\']pow_challenge["\'][^>]+value=["\']([^"\']+)["\']', page_html) or re.search(r'value=["\']([^"\']+)["\'][^>]+name=["\']pow_challenge["\']', page_html)
            diff_m = re.search(r'name=["\']pow_diff["\'][^>]+value=["\'](\d+)["\']', page_html) or re.search(r'value=["\'](\d+)["\'][^>]+name=["\']pow_diff["\']', page_html)
            if not chal_m or not diff_m:
                break
            nonce = solve_proof_of_work(chal_m.group(1), int(diff_m.group(1)))
            if not nonce:
                break
            post_data = urllib.parse.urlencode({
                'pow_challenge': chal_m.group(1),
                'pow_diff': diff_m.group(1),
                'pow_nonce': nonce
            }).encode('utf-8')
            req = urllib.request.Request(
                final_url,
                data=post_data,
                headers={'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': final_url}
            )
            with opener.open(req, timeout=8) as resp2:
                page_html = resp2.read().decode('utf-8', errors='ignore')

        # Check for var u = [...]
        js_m = re.search(r'var\s+u\s*=\s*\[(.*?)\]\.join\(["\']["\']\)', page_html, re.S)
        if js_m:
            dllink = js_m.group(1).replace('","', '').replace("','", '').replace('"', '').replace("'", '').replace('\\', '').strip()
            if dllink.startswith('http'):
                fname = urllib.parse.unquote(dllink.split('?')[0].rstrip('/').split('/')[-1])
                return {'success': True, 'url': dllink, 'name': fname}

        # Check for direct <source> or download anchor
        for pat in (
            r'<source[^>]+src=["\'](https?://[^"\']+)["\']',
            r'<a[^>]+class=["\'][^"\']*btn-main[^"\']*["\'][^>]+href=["\'](https?://[^"\']+)["\']',
            r'<a[^>]+href=["\'](https?://sunscreenisvital\.live/[^"\']+)["\']'
        ):
            m = re.search(pat, page_html, re.I)
            if m:
                dllink = html_lib.unescape(m.group(1)).strip()
                fname = urllib.parse.unquote(dllink.split('?')[0].rstrip('/').split('/')[-1])
                return {'success': True, 'url': dllink, 'name': fname}
    except Exception:
        pass

    # 2. Dynamic WebAssembly verification challenge (FileDitch September 2026 update)
    # Uses Playwright headless Chromium / Chrome to solve the canvas + WASM PoW challenge
    js_helper = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fileditch_playwright_resolver.js')
    if os.path.exists(js_helper):
        try:
            res = subprocess.run(
                ['node', js_helper, url],
                capture_output=True,
                text=True,
                timeout=40
            )
            if res.returncode == 0 and res.stdout:
                data = json.loads(res.stdout.strip())
                if data.get('success') and data.get('url'):
                    return data
                elif data.get('error'):
                    return {'success': False, 'error': data.get('error')}
        except Exception as e:
            return {'success': False, 'error': f'Playwright resolver failed: {e}'}

    return {'success': False, 'error': 'Failed to solve FileDitch WebAssembly challenge'}

if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else ''
    print(json.dumps(resolve_fileditch(target)))
