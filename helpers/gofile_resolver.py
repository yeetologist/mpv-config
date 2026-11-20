import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')  # ty: ignore[not-callable]  # hasattr narrowing
    except Exception:
        pass

def get_candidate_passwords(url):
    passwords = []
    # 1. From URL fragment / query: #password=secret or ?password=secret or #secret
    m = re.search(r'[#&]password=([^&#]+)', url, re.IGNORECASE)
    if m:
        passwords.append(urllib.parse.unquote(m.group(1)))
    else:
        parsed = urllib.parse.urlparse(url)
        frag = parsed.fragment
        if frag and not frag.startswith('file=') and not frag.startswith('mpv'):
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

def resolve(url_or_cid):
    target_file_id = None
    passwords = []

    if url_or_cid.startswith('http'):
        m_cid = re.search(r'gofile\.io/(?:#download#|\?c=|d/)([A-Za-z0-9\-_]+)', url_or_cid)
        content_id = m_cid.group(1) if m_cid else url_or_cid.rstrip('/').split('/')[-1]
        m_file = re.search(r'[#&]file=([a-fA-F0-9\-]+)', url_or_cid)
        if m_file:
            target_file_id = m_file.group(1)
        passwords = get_candidate_passwords(url_or_cid)
    else:
        content_id = url_or_cid

    ua = 'JDownloader<->Gofile'
    try:
        # 1. POST /accounts (GofileIo.java lines 209-229)
        req1 = urllib.request.Request(
            'https://api.gofile.io/accounts',
            data=b'{}',
            headers={
                'User-Agent': ua,
                'Content-Type': 'application/json',
                'Origin': 'https://gofile.io',
                'Referer': 'https://gofile.io'
            }
        )
        with urllib.request.urlopen(req1, timeout=10) as r1:
            token = json.loads(r1.read().decode('utf-8'))['data']['token']

        # 2. Compute X-Website-Token (GoFileIoCrawler.java lines 55-63)
        time_block = int(time.time()) // 14400
        wt_raw = f'{ua}::::{token}::{time_block}::9844d94d963d30'
        wt = hashlib.sha256(wt_raw.encode('utf-8')).hexdigest()

        # 3. Query /contents/<id> with password attempts if necessary
        candidates = passwords if passwords else [None]
        res = None
        for pw in candidates:
            query = f'contentId={urllib.parse.quote(content_id)}'
            if pw:
                pw_hash = hashlib.sha256(pw.encode('utf-8')).hexdigest()
                query += f'&password={pw_hash}'
            url = f'https://api.gofile.io/contents/{content_id}?{query}'
            req2 = urllib.request.Request(
                url,
                headers={
                    'User-Agent': ua,
                    'Authorization': f'Bearer {token}',
                    'X-Website-Token': wt,
                    'Cookie': f'accountToken={token}',
                    'Origin': 'https://gofile.io',
                    'Referer': 'https://gofile.io'
                }
            )
            with urllib.request.urlopen(req2, timeout=10) as r2:
                res = json.loads(r2.read().decode('utf-8'))

            if res.get('status') == 'ok':
                break
            pw_status = str(res.get('data', {}).get('passwordStatus', '')).lower()
            if 'password' not in pw_status:
                break

        if not res or res.get('status') != 'ok':
            status = str((res or {}).get('status') or '')
            pw_status = str((res or {}).get('data', {}).get('passwordStatus', '')).lower()
            if 'password' in pw_status or 'password' in status.lower():
                return {'success': False, 'error': 'Password required for this Gofile. Append #password=... or add to mpv/passwords.txt'}
            if status == 'error-notPremium':
                return {'success': False, 'error': 'Gofile: premium account required for this link'}
            return {'success': False, 'error': f"Gofile API status: {status or 'Unknown'}"}

        item = res.get('data', {})
        if item.get('canAccess') is False:
            # JDownloader throws AccountRequiredException("Private link") here
            # (GoFileIoCrawler.java:126); without this the folder just looks empty.
            return {'success': False, 'error': 'Gofile: private link - requires an account that owns or was granted access'}
        if item.get('type') == 'folder':
            children = item.get('children', {})
            for cid, child in children.items():
                if child.get('type') == 'file':
                    if target_file_id and cid != target_file_id and child.get('id') != target_file_id:
                        continue
                    dl_url = child.get('link') or child.get('directLink')
                    if dl_url:
                        return {
                            'success': True,
                            'url': dl_url,
                            'token': token,
                            'name': child.get('name')
                        }
        dl_url = item.get('link') or item.get('directLink')
        if dl_url:
            return {
                'success': True,
                'url': dl_url,
                'token': token,
                'name': item.get('name')
            }
        return {'success': False, 'error': 'No downloadable file found in Gofile response'}
    except Exception as e:
        return {'success': False, 'error': str(e)}

def cli(target):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve(target), 30, 'Gofile resolver')


if __name__ == '__main__':
    cid = sys.argv[1] if len(sys.argv) > 1 else 'QGUaoZeo'
    print(json.dumps(cli(cid)))
