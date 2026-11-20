import base64
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from urllib.parse import quote, unquote, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

def get_candidate_passwords(url):
    passwords = []
    # 1. From URL fragment / query: #password=secret or ?password=secret or #secret
    m = re.search(r'[#&]password=([^&#]+)', url, re.IGNORECASE)
    if m:
        passwords.append(unquote(m.group(1)))
    else:
        parsed = urlparse(url)
        frag = parsed.fragment
        if frag and not frag.startswith('fileId=') and not frag.startswith('mpv'):
            passwords.append(unquote(frag))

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

# FilesterMeFolder.findPasswordForm() also matches a submit labelled "Folder password",
# not just "Access Folder": some folders render the form without the password-form class.
# Scoped to <form> like JD's getFormByRegex so a stray label cannot fake a lock.
PASSWORD_FORM_RE = re.compile(r'<form[^>]*>(?:(?!</form>).)*?>\s*(?:Access\s*Folder|Folder\s*password)\s*<', re.DOTALL | re.IGNORECASE)

def has_password_form(html):
    return ('password-form' in html or 'Password Required' in html
            or bool(PASSWORD_FORM_RE.search(html)))

def unlock_filester_password(opener, host, page_url, html, passwords):
    nonce_m = re.search(r'name=["\']nonce["\']\s+value=["\']([^"\']+)["\']', html)
    action_m = re.search(r'action=["\']([^"\']+)["\']', html)
    if not nonce_m or not action_m:
        return False

    nonce = nonce_m.group(1)
    action_url = urllib.parse.urljoin(page_url, action_m.group(1))

    for pw in passwords:
        timestamp = int(time.time() * 1000)
        payload = f"{pw}|{timestamp}|{nonce}"
        encoded_pw = base64.b64encode(payload.encode('utf-8')).decode('ascii')

        post_data = urllib.parse.urlencode({
            'nonce': nonce,
            'password': encoded_pw
        }).encode('utf-8')

        req = urllib.request.Request(
            action_url,
            data=post_data,
            headers={
                'User-Agent': USER_AGENT,
                'Content-Type': 'application/x-www-form-urlencoded',
                'Referer': page_url,
                'Origin': f'https://{host}'
            }
        )
        try:
            with opener.open(req, timeout=10) as resp:
                resp_html = resp.read().decode('utf-8', 'ignore')
                if not has_password_form(resp_html):
                    return True
        except Exception:
            continue

    return False

def resolve(url_or_slug, host=None):
    raw_url = url_or_slug
    if url_or_slug.startswith('http'):
        parsed = urlparse(url_or_slug)
        host = parsed.netloc
        slug = parsed.path.rstrip('/').split('/')[-1]
    else:
        slug = url_or_slug
        if not host:
            host = 'filester.me'

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    opener.addheaders = [('User-Agent', USER_AGENT)]

    page_url = f'https://{host}/d/{slug}'
    passwords = get_candidate_passwords(raw_url)

    # 1. Fetch landing page to check for password protection
    landing_error = None
    try:
        with opener.open(page_url, timeout=10) as p_resp:
            landing_html = p_resp.read().decode('utf-8', 'ignore')

        if has_password_form(landing_html):
            if not passwords:
                return {
                    'success': False,
                    'error': 'Password required. Append #password=yourpassword to URL or add to mpv/passwords.txt'
                }
            unlocked = unlock_filester_password(opener, host, page_url, landing_html, passwords)
            if not unlocked:
                return {
                    'success': False,
                    'error': 'Incorrect password entered'
                }
    except Exception as e:
        # Landing page may simply be redundant; the API call below is the real path. Keep the
        # reason anyway so a failure there can name it instead of a bare generic message.
        landing_error = e

    # 2. Build public v2 download API request (FilesterMe.java lines 178-194)
    api_url = f'https://{host}/v2/api/public/download'
    body = json.dumps({'file_slug': slug}).encode('utf-8')
    req = urllib.request.Request(
        api_url,
        data=body,
        headers={
            'User-Agent': USER_AGENT,
            'Content-Type': 'application/json',
            'Referer': page_url,
            'Origin': f'https://{host}'
        }
    )

    try:
        with opener.open(req, timeout=10) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            if data.get('success'):
                server = data.get('server')
                file_id = data.get('file')
                token = data.get('token')
                name = data.get('name') or slug
                encoded_name = quote(str(name), safe='')
                dl_url = f'{server}/v2/{file_id}?token={token}&download=true&n={encoded_name}'
                return {
                    'success': True,
                    'url': dl_url,
                    'name': name,
                    'file': file_id,
                    'server': server
                }
            else:
                return {
                    'success': False,
                    'error': f"{data.get('error', 'Error')}: {data.get('message', 'Unknown error')}"
                }
    except urllib.error.HTTPError as e:
        if e.code == 429:
            return {'success': False, 'error': 'HTTP 429 Too Many Requests'}
        if e.code == 403:
            return {'success': False, 'error': 'Password required or forbidden (HTTP 403)'}
        return {'success': False, 'error': f'HTTP Error {e.code}: {e.reason}'}
    except Exception as e:
        detail = f' (landing page: {landing_error})' if landing_error else ''
        return {'success': False, 'error': f'Request failed: {e}{detail}'}

def cli(target, host=None):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve(target, host), 30, 'Filester resolver')


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else 'https://filester.gg/d/Ei9mUk3'
    host = sys.argv[2] if len(sys.argv) > 2 else None
    print(json.dumps(cli(target, host)))
