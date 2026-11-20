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

# >>> JD-SYNC: alldebrid (generated from hoster/AllDebridCom.java; run helpers/jd_sync.py --apply)
ALLDEBRID_API_BASE = 'https://api.alldebrid.com/v4.1'
# <<< JD-SYNC: alldebrid

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

def parse_api_key_from_text(text):
    if not text:
        return ''
    lines = [line.strip() for line in text.splitlines() if line.strip() and not line.strip().startswith('#')]
    # 1. Look for explicit Account A / 1
    for line in lines:
        m = re.match(r'^(?:ACCOUNT_?|KEY_?)?(?:A|1)\s*=\s*([A-Za-z0-9]{20})', line, re.IGNORECASE)
        if m:
            return m.group(1)
    # 2. Look for any line matching 20-char key
    for line in lines:
        m = re.match(r'^([A-Za-z0-9]{20})$', line)
        if m:
            return m.group(1)
    # 3. Fallback: match any 20-char alphanumeric sequence
    m = re.search(r'[A-Za-z0-9]{20}', text)
    if m:
        return m.group(0)
    return ''

def get_alldebrid_api_key():
    candidates = [
        r'E:\dl\Programs\bin\alldebrid_key.txt',
        os.path.join(os.environ.get('APPDATA', ''), r'mpv\alldebrid_key.txt'),
        os.path.join(os.path.dirname(__file__), '..', 'alldebrid_key.txt')
    ]
    for p in candidates:
        if os.path.isfile(p):
            try:
                with open(p, 'r', encoding='utf-8') as f:
                    content = f.read()
                    parsed = parse_api_key_from_text(content)
                    if parsed:
                        return parsed
            except Exception:
                pass
    env_val = os.environ.get('ALLDEBRID_API_KEY', '').strip()
    return parse_api_key_from_text(env_val) if env_val else ''

def get_candidate_passwords(url):
    passwords = []
    # 1. From URL fragment / query: #password=secret or ?password=secret or #secret
    m = re.search(r'[#&]password=([^&#]+)', url, re.IGNORECASE)
    if m:
        passwords.append(urllib.parse.unquote(m.group(1)))
    else:
        parsed = urllib.parse.urlparse(url)
        frag = parsed.fragment
        if frag and not frag.startswith('fileId=') and not frag.startswith('file=') and not frag.startswith('mpv'):
            passwords.append(urllib.parse.unquote(frag))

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

def unlock_link(link, api_key=None):
    if not api_key:
        api_key = get_alldebrid_api_key()
    if not api_key:
        return {'success': False, 'error': 'No AllDebrid API key found in E:\\dl\\Programs\\bin\\alldebrid_key.txt or APPDATA\\mpv'}

    if 'mega.nz' in link or 'mega.co.nz' in link:
        clean_link = re.sub(r'[#&]password=[^&#]+', '', link)
    else:
        clean_link = link.split('#')[0]
    candidate_passwords = get_candidate_passwords(link)
    passwords_to_try = candidate_passwords if candidate_passwords else [None]

    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'mpv-alldebrid-resolver/1.0'
    }

    last_error = None
    for pw in passwords_to_try:
        post_params = {'link': clean_link}
        if pw:
            post_params['password'] = pw
        data = urllib.parse.urlencode(post_params).encode('utf-8')
        req = urllib.request.Request(
            f'{ALLDEBRID_API_BASE}/link/unlock?agent=mpv',
            data=data,
            headers=headers
        )

        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                res = json.loads(resp.read().decode('utf-8'))

            if res.get('status') == 'success':
                d = res.get('data', {})
                dl_link = d.get('link')
                filename = d.get('filename') or 'AllDebrid Stream'
                filesize = d.get('filesize', 0)
                link_id = d.get('id')

                # Handle delayed links (AllDebrid server caching)
                delayed_id = d.get('delayed')
                if delayed_id and not dl_link:
                    poll_start = time.time()
                    while time.time() - poll_start < 6:
                        time.sleep(1.5)
                        poll_data = urllib.parse.urlencode({'id': delayed_id}).encode('utf-8')
                        poll_req = urllib.request.Request(
                            f'{ALLDEBRID_API_BASE}/link/delayed?agent=mpv',
                            data=poll_data,
                            headers=headers
                        )
                        try:
                            with urllib.request.urlopen(poll_req, timeout=10) as poll_resp:
                                poll_res = json.loads(poll_resp.read().decode('utf-8'))
                                if poll_res.get('status') == 'success':
                                    pdata = poll_res.get('data', {})
                                    if pdata.get('status') == 2:  # Ready
                                        dl_link = pdata.get('link')
                                        filename = pdata.get('filename') or filename
                                        filesize = pdata.get('filesize') or filesize
                                        break
                        except Exception:
                            pass

                # Handle streaming links fallback (e.g. video streams where dl_link is in streams array)
                if not dl_link and d.get('streams'):
                    streams = d.get('streams', [])
                    best_stream = max(streams, key=lambda s: s.get('qualityRank', 0), default=None)
                    if best_stream and best_stream.get('id'):
                        stream_data = urllib.parse.urlencode({
                            'id': link_id,
                            'stream': best_stream.get('id')
                        }).encode('utf-8')
                        stream_req = urllib.request.Request(
                            f'{ALLDEBRID_API_BASE}/link/streaming?agent=mpv',
                            data=stream_data,
                            headers=headers
                        )
                        try:
                            with urllib.request.urlopen(stream_req, timeout=10) as s_resp:
                                s_res = json.loads(s_resp.read().decode('utf-8'))
                                if s_res.get('status') == 'success':
                                    dl_link = s_res.get('data', {}).get('link')
                        except Exception as poll_err:
                            last_error = f'delayed poll failed: {poll_err}'

                if not dl_link:
                    if delayed_id:
                        return {'success': False, 'error': f'AllDebrid is still caching this file (delayed id: {delayed_id}); {last_error or "no poll result"}. Retry in a few moments.'}
                    return {'success': False, 'error': 'AllDebrid succeeded but returned no download link'}

                # Prefer local WebDAV drives (W:, X: from Stream-Drive.ps1) for smooth streaming without AllDebrid 16-request rate limit
                stream_url = dl_link
                for d in [r'W:\\', r'X:\\']:
                    if not os.path.isdir(d):
                        continue
                    # 1. Check direct link in links/
                    c_link = os.path.join(d, 'links', filename)
                    if os.path.exists(c_link):
                        stream_url = c_link
                        break
                    # 2. Check if file exists under cached magnets folders on SSD
                    remote_name = 'alldebrid_1' if d.startswith('W') else 'alldebrid_2'
                    vfs_dir = os.path.join(r'E:\dl\rclone_cache\vfs', remote_name, 'magnets')
                    if os.path.isdir(vfs_dir):
                        try:
                            for entry in os.scandir(vfs_dir):
                                if entry.is_dir():
                                    cand = os.path.join(d, 'magnets', entry.name, filename)
                                    if os.path.exists(cand):
                                        stream_url = cand
                                        break
                            if stream_url != dl_link:
                                break
                        except Exception:
                            pass

                return {
                    'success': True,
                    'url': stream_url,
                    'filename': filename,
                    'filesize': filesize,
                    'id': link_id
                }
            else:
                err = res.get('error', {})
                code = err.get('code', 'UNKNOWN_ERROR')
                msg = err.get('message', 'Failed to unlock link')
                last_error = f'{code}: {msg}'
                if code != 'LINK_PASSWORD_PROTECTED':
                    break
        except urllib.error.HTTPError as e:
            try:
                err_json = json.loads(e.read().decode('utf-8'))
                err = err_json.get('error', {})
                last_error = f"{err.get('code', 'HTTP_ERROR')}: {err.get('message', str(e))}"
            except Exception:
                last_error = f'HTTP Error {e.code}: {e.reason}'
            break
        except Exception as e:
            last_error = f'Request failed: {e!s}'
            break

    return {'success': False, 'error': last_error or 'Failed to unlock AllDebrid link'}

def main():
    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'No link provided'}))
        sys.exit(1)

    url = sys.argv[1].strip()
    result = run_with_deadline(lambda: unlock_link(url), 45, 'AllDebrid resolver')
    print(json.dumps(result))

if __name__ == '__main__':
    main()
