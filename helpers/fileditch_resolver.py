import hashlib
import html as html_lib
import http.cookiejar
import json
import os
import re
import subprocess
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

def _is_compiled():
    """True under Nuitka (it defines ``__compiled__``; ``sys.frozen`` is the PyInstaller flag)."""
    return bool(getattr(sys, 'frozen', False)) or globals().get('__compiled__') is not None


def _helpers_dir():
    """Where the sibling files really live.

    Under Nuitka onefile ``__file__`` points into the extraction temp directory, which holds
    only what was bundled - the Node helper is a data file next to the sources, so resolve it
    from the install location instead.
    """
    if _is_compiled():
        return os.path.join(os.environ.get('APPDATA', ''), 'mpv', 'helpers')
    return os.path.dirname(os.path.abspath(__file__))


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
    max_iterations = 1 << min(diff + 8, 28)  # JD FileDitchCom.java:214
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

        # Fast-fail on deleted/unreachable files (FileDitchCom.java:136-140)
        if re.search(r'<h2>\s*File unreachable\s*</h2>', page_html, re.IGNORECASE) or re.search(r'>\s*This file has probably been removed', page_html, re.IGNORECASE):
            return {'success': False, 'error': 'File unreachable or removed'}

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
            # JDownloader submits the whole challenge form (`br.submitForm(pow)`), not just the
            # three known fields: any extra hidden input the site adds would reject our POST.
            fields = {
                'pow_challenge': chal_m.group(1),
                'pow_diff': diff_m.group(1),
                'pow_nonce': nonce,
            }
            form_m = re.search(r'<form\b[^>]*>(?:(?!</form>).)*?pow_challenge.*?</form>', page_html, re.DOTALL | re.IGNORECASE)
            if form_m:
                for tag in re.finditer(r'<input\b[^>]*>', form_m.group(0), re.IGNORECASE):
                    name_m2 = re.search(r'name=["\']([^"\']+)["\']', tag.group(0), re.IGNORECASE)
                    if not name_m2:
                        continue
                    value_m2 = re.search(r'value=["\']([^"\']*)["\']', tag.group(0), re.IGNORECASE)
                    fields[name_m2.group(1)] = html_lib.unescape(value_m2.group(1)) if value_m2 else ''
                fields['pow_nonce'] = nonce
            post_data = urllib.parse.urlencode(fields).encode('utf-8')
            req = urllib.request.Request(
                final_url,
                data=post_data,
                headers={'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': final_url}
            )
            with opener.open(req, timeout=8) as resp2:
                page_html = resp2.read().decode('utf-8', errors='ignore')

        # Check for var u = [...]
        js_m = re.search(r'var\s+u\s*=\s*\[(.*?)\]\.join\(["\']["\']\)', page_html, re.DOTALL)
        if js_m:
            dllink = js_m.group(1).replace('","', '').replace("','", '').replace('"', '').replace("'", '').replace('\\', '').strip()
            if dllink.startswith('http'):
                fname = urllib.parse.unquote(dllink.split('?')[0].rstrip('/').split('/')[-1])
                return {'success': True, 'url': dllink, 'name': fname}

        # Check for direct <source> or download anchor
        fetch_error = None
        for pat in (
            r'<source[^>]+src=["\'](https?://[^"\']+)["\']',
            r'<a[^>]+class=["\'][^"\']*btn-main[^"\']*["\'][^>]+href=["\'](https?://[^"\']+)["\']',
            r'<a[^>]+href=["\'](https?://sunscreenisvital\.live/[^"\']+)["\']'
        ):
            m = re.search(pat, page_html, re.IGNORECASE)
            if m:
                dllink = html_lib.unescape(m.group(1)).strip()
                fname = urllib.parse.unquote(dllink.split('?')[0].rstrip('/').split('/')[-1])
                return {'success': True, 'url': dllink, 'name': fname}
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410):
            return {'success': False, 'error': f'File not found (HTTP {exc.code})'}
        if exc.code >= 500:
            # CDN/origin failure: the browser sees the same wall, so do not spend 40 s on Playwright.
            return {'success': False, 'error': f'Host error (HTTP {exc.code}); try again later'}
        fetch_error = exc
    except Exception as exc:
        fetch_error = exc

    # 2. Dynamic WebAssembly verification challenge (FileDitch September 2026 update)
    # Uses Playwright headless Chromium / Chrome to solve the canvas + WASM PoW challenge
    js_helper = os.path.join(_helpers_dir(), 'fileditch_playwright_resolver.js')
    if not os.path.exists(js_helper):
        # Say so: without this the only symptom is the generic challenge message below.
        return {'success': False,
                'error': f'Playwright helper not found at {js_helper}; cannot solve the WASM challenge'}
    if os.path.exists(js_helper):
        try:
            res = subprocess.run(
                ['node', js_helper, url], check=False,
                capture_output=True,
                text=True,
                timeout=40
            )
            # The JS helper prints its verdict as JSON and exits 1 when playwright-core is
            # missing (fileditch_playwright_resolver.js:20-21), so never gate parsing on the
            # exit code - otherwise the real reason is replaced by the generic message below.
            data = None
            if res.stdout:
                try:
                    data = json.loads(res.stdout.strip())
                except ValueError:
                    data = None
            if data and data.get('success') and data.get('url'):
                return data
            if data and data.get('error'):
                return {'success': False, 'error': f"Playwright resolver: {data.get('error')}"}
            detail = (res.stderr or '').strip().splitlines()[-1:] or ['']
            if detail[0]:
                return {'success': False, 'error': f'Playwright resolver failed: {detail[0][:200]}'}
        except Exception as e:
            return {'success': False, 'error': f'Playwright resolver failed: {e}'}

    detail = f' (plain fetch failed: {fetch_error})' if fetch_error else ''
    return {'success': False, 'error': f'Failed to solve FileDitch WebAssembly challenge{detail}'}

def cli(target):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve_fileditch(target), 75, 'FileDitch resolver')


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else ''
    print(json.dumps(cli(target)))
