import base64
import hashlib
import html as html_lib
import http.cookiejar
import io
import json
import os
import re
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

MAX_FOLDER_PAGES = 200  # hard ceiling; JD's own crawlers stop on content, not page count

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

try:
    from Crypto.Cipher import AES
except ImportError:
    AES = None

if isinstance(sys.stdout, io.TextIOWrapper):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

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
    lower = urllib.parse.unquote(text.split('?', 1)[0].split('#', 1)[0]).lower()
    _, ext = os.path.splitext(lower)
    return ext in ARCHIVE_EXTS or bool(SPLIT_ARCHIVE_RE.search(lower))

def get_candidate_passwords(url):
    passwords = []
    # 1. From URL fragment / query: #password=secret or ?password=secret or #secret
    m = re.search(r'[#&]password=([^&#]+)', url, re.IGNORECASE)
    if m:
        passwords.append(urllib.parse.unquote(m.group(1)))
    else:
        parsed = urllib.parse.urlparse(url)
        frag = parsed.fragment
        if frag and not frag.startswith('fileId=') and not frag.startswith('mpv') and not frag.startswith('accountToken='):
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

# >>> JD-SYNC: pixeldrain (generated from hoster/PixeldrainCom.java; run helpers/jd_sync.py --apply)
# eu.cc is this setup's own 6 GB-limit mirror, not a JDownloader domain
PIXELDRAIN_DOMAINS_RE = '(?:pixeldra\\.in|pixeldrain\\.biz|pixeldrain\\.com|pixeldrain\\.dev|pixeldrain\\.net|pixeldrain\\.nl|pixeldrain\\.tech|pixeldrain\\.eu\\.cc)'
# <<< JD-SYNC: pixeldrain

def resolve_pixeldrain(url):
    list_match = re.search(rf'{PIXELDRAIN_DOMAINS_RE}/(?:l|api/list)/([a-zA-Z0-9_-]+)(?:(?:\?embed)?#item=(\d+))?', url)
    fs_match = re.search(rf'{PIXELDRAIN_DOMAINS_RE}/(?:d|filesystem|api/filesystem)/([a-zA-Z0-9_/\-.%]+)', url)

    if list_match:
        list_id = list_match.group(1)
        target_idx_str = list_match.group(2)
        target_idx = int(target_idx_str) if target_idx_str is not None else None

        api_url = f'https://pixeldrain.com/api/list/{list_id}'
        req = urllib.request.Request(api_url, headers={'User-Agent': 'JDownloader'})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode('utf-8'))

        title = data.get('title') or f'Pixeldrain List {list_id}'
        raw_files = data.get('files', [])
        files = []
        for idx, f in enumerate(raw_files):
            if target_idx is not None and idx != target_idx:
                continue
            fid = f.get('id')
            fname = f.get('name') or fid
            stream_url = f'https://cdn.pixeldrain.eu.cc/{fid}'
            files.append({
                'name': fname,
                'url': stream_url,
                'size': f.get('size', 0)
            })
        if target_idx is not None and len(files) == 1:
            return {'success': True, 'is_folder': False, 'title': files[0]['name'], 'files': files}
        return {'success': True, 'is_folder': True, 'title': title, 'files': files}

    elif fs_match:
        # PixeldrainComFolder.java lines 130-244: /api/filesystem/<folderPath>?stat
        raw_path = fs_match.group(1).split('?')[0].split('#')[0].rstrip('/')
        queue = [raw_path]
        visited = set()
        files = []
        root_title = None

        while queue and len(visited) < 25:
            curr_path = queue.pop(0)
            if curr_path in visited:
                continue
            visited.add(curr_path)

            api_url = f'https://pixeldrain.com/api/filesystem/{curr_path}?stat'
            req = urllib.request.Request(api_url, headers={'User-Agent': 'JDownloader'})
            try:
                with urllib.request.urlopen(req, timeout=12) as resp:
                    data = json.loads(resp.read().decode('utf-8'))
            except Exception as e:
                if not files:
                    return {'success': False, 'error': f'Failed to query Pixeldrain filesystem: {e}'}
                break

            children = data.get('children') or []
            path_list = data.get('path') or []

            if not root_title and path_list:
                root_title = path_list[-1].get('name') or curr_path.split('/')[-1]

            # If children is empty and path_list is non-empty, URL points to a single file (PixeldrainComFolder.java:151-155)
            look_for_single = (len(children) == 0 and len(path_list) > 0)
            items = path_list if look_for_single else children

            for item in items:
                itype = (item.get('type') or '').lower()
                ipath = item.get('path') or ''
                if itype == 'file':
                    if look_for_single and not curr_path.endswith(ipath.lstrip('/')):
                        continue
                    fname = item.get('name') or ipath.rsplit('/', 1)[-1]
                    encoded_path = '/'.join(urllib.parse.quote(seg, safe='') for seg in ipath.lstrip('/').split('/'))
                    stream_url = f'https://cdn.pixeldrain.eu.cc/d/{encoded_path}'
                    files.append({
                        'name': fname,
                        'url': stream_url,
                        'size': item.get('file_size', 0)
                    })
                elif itype == 'dir' and not look_for_single:
                    sub_path = ipath.lstrip('/')
                    if sub_path and sub_path not in visited:
                        queue.append(sub_path)

        title = root_title or raw_path.split('/')[-1] or 'Pixeldrain Folder'
        if len(files) == 1 and look_for_single:
            return {'success': True, 'is_folder': False, 'title': files[0]['name'], 'files': files}
        return {'success': True, 'is_folder': True, 'title': title, 'files': files}

    return {'success': False, 'error': 'Not a Pixeldrain folder/list'}

def resolve_gofile(url):
    m = re.search(r'gofile\.io/(?:#download#|\?c=|d/)([a-zA-Z0-9_-]+)', url)
    if not m:
        return {'success': False, 'error': 'Invalid Gofile URL'}
    root_id = m.group(1)

    target_file_m = re.search(r'[#&]file=([a-fA-F0-9\-]+)', url)
    target_file_id = target_file_m.group(1) if target_file_m else None

    pass_m = re.search(r'[#&]password=([^&#]+)', url)
    password_hash = hashlib.sha256(urllib.parse.unquote(pass_m.group(1)).encode('utf-8')).hexdigest() if pass_m else None
    if not password_hash:
        c_pws = get_candidate_passwords(url)
        if c_pws:
            password_hash = hashlib.sha256(c_pws[0].encode('utf-8')).hexdigest()

    ua = 'JDownloader<->Gofile'

    # 1. Fetch token (GofileIo.java lines 209-229)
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

    # 2. Compute WT (GoFileIoCrawler.java lines 55-63)
    time_block = int(time.time()) // 14400
    wt_raw = f'{ua}::::{token}::{time_block}::9844d94d963d30'
    wt = hashlib.sha256(wt_raw.encode('utf-8')).hexdigest()

    # 3. BFS over folder & nested subfolders (GoFileIoCrawler.java lines 152-181)
    queue = [root_id]
    visited = set()
    files = []
    root_title = None
    is_single_file = False

    while queue and len(visited) < 20:
        content_id = queue.pop(0)
        if content_id in visited:
            continue
        visited.add(content_id)

        query = f'contentId={urllib.parse.quote(content_id)}'
        if password_hash:
            query += f'&password={password_hash}'
        req2 = urllib.request.Request(
            f'https://api.gofile.io/contents/{content_id}?{query}',
            headers={
                'User-Agent': ua,
                'Authorization': f'Bearer {token}',
                'X-Website-Token': wt,
                'Cookie': f'accountToken={token}',
                'Origin': 'https://gofile.io',
                'Referer': 'https://gofile.io'
            }
        )
        try:
            with urllib.request.urlopen(req2, timeout=12) as r2:
                res = json.loads(r2.read().decode('utf-8'))
        except Exception:
            break

        status = str(res.get('status') or '')
        if status == 'error-notPremium':
            return {'success': False, 'error': 'Gofile: premium account required for this link'}
        if status != 'ok':
            if not files:
                return {'success': False, 'error': f"Gofile status: {status}"}
            break

        data = res.get('data', {})
        if data.get('canAccess') is False:
            # JDownloader raises AccountRequiredException("Private link") here: the folder/file
            # exists but this anonymous token may not list it.
            return {'success': False, 'error': 'Gofile: private link - requires an account that owns or was granted access'}
        item_type = data.get('type')
        if not root_title:
            root_title = data.get('name') or f'Gofile {root_id}'

        if item_type == 'folder':
            children = data.get('children', {})
            for cid, child in children.items():
                ctype = (child.get('type') or '').lower()
                if ctype == 'file':
                    if target_file_id and cid != target_file_id and child.get('id') != target_file_id:
                        continue
                    cname = child.get('name') or cid
                    clink = child.get('link') or child.get('directLink')
                    if clink:
                        sep = '&' if '?' in clink else '?'
                        auth_link = f'{clink}{sep}accountToken={token}#accountToken={token}'
                        files.append({
                            'name': cname,
                            'url': auth_link,
                            'size': child.get('size', 0)
                        })
                elif ctype == 'folder' and not target_file_id:
                    sub_code = child.get('code') or child.get('id')
                    if sub_code and sub_code not in visited:
                        queue.append(sub_code)
        elif item_type == 'file':
            is_single_file = True
            link = data.get('link') or data.get('directLink')
            if link:
                sep = '&' if '?' in link else '?'
                auth_link = f'{link}{sep}accountToken={token}#accountToken={token}'
                files.append({'name': root_title, 'url': auth_link, 'size': data.get('size', 0)})

    if not files:
        return {'success': False, 'error': 'No downloadable files found in Gofile link'}

    if is_single_file or (target_file_id and len(files) == 1):
        return {
            'success': True,
            'is_folder': False,
            'title': files[0]['name'],
            'token': token,
            'files': files
        }

    return {'success': True, 'is_folder': True, 'title': root_title, 'token': token, 'files': files}

def resolve_bunkr(url):
    m = re.search(r'https?://(?:[\w.]+\.)?(bunkr\.[a-z]{2,6}|bunkrr\.[a-z]{2,6})/a/([a-zA-Z0-9_-]+)', url)
    if not m:
        return {'success': False, 'error': 'Not a Bunkr album'}
    domain = m.group(1).lower()
    if domain in DEAD_BUNKR_DOMAINS:
        domain = MAIN_BUNKR_DOMAIN
    album_id = m.group(2)

    target_url = f'https://{domain}/a/{album_id}?advanced=1'
    req = urllib.request.Request(target_url, headers={'User-Agent': USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            html = resp.read().decode('utf-8', errors='ignore')
            final_host = urllib.parse.urlparse(resp.geturl()).netloc or domain
    except Exception:
        target_url = f'https://{domain}/a/{album_id}'
        req = urllib.request.Request(target_url, headers={'User-Agent': USER_AGENT})
        with urllib.request.urlopen(req, timeout=12) as resp:
            html = resp.read().decode('utf-8', errors='ignore')
            final_host = urllib.parse.urlparse(resp.geturl()).netloc or domain

    title_m = re.search(r'<title>(.*?)</title>', html, re.IGNORECASE | re.DOTALL)
    title = html_lib.unescape(title_m.group(1).split('|')[0]).strip() if title_m else f'Bunkr Album {album_id}'

    files = []
    # 1. Look for window.albumFiles JSON (BunkrAlbum.java lines 155-209)
    json_m = re.search(r'window\.albumFiles\s*=\s*(\[.*?\])\s*;', html, re.DOTALL)
    if json_m:
        raw_json = json_m.group(1)
        items = None
        try:
            # JDownloader BunkrAlbum.java line 198: .replaceAll("({\\s*,)\\s*(\\w+)\\s*:", "$1\"$2\":").replace("\\'", "'")
            cleaned_json = re.sub(r'([{\s,])(\w+):', r'\1"\2":', raw_json)
            cleaned_json = cleaned_json.replace(r"\'", "'")
            cleaned_json = re.sub(r',\s*([\]}])', r'\1', cleaned_json)
            cleaned_json = re.sub(r'\\([^"\\/bfnrtu])', r'\1', cleaned_json)
            items = json.loads(cleaned_json)
        except Exception:
            items = None

        if not items:
            # Fallback regex extraction on raw_json
            items = []
            for item_match in re.finditer(r'\{[^{}]*?["\']?slug["\']?\s*:\s*["\']([^"\']+)["\'][^{}]*?\}', raw_json, re.DOTALL):
                obj_str = item_match.group(0)
                slug = item_match.group(1)
                orig_m = re.search(r'["\']?original["\']?\s*:\s*["\']((?:\\.|[^"\\])*)["\']', obj_str)
                name_m = re.search(r'["\']?name["\']?\s*:\s*["\']((?:\\.|[^"\\])*)["\']', obj_str)
                raw_name = (orig_m.group(1) if orig_m else None) or (name_m.group(1) if name_m else slug)
                raw_name = raw_name.replace(r"\'", "'").replace(r'\"', '"')
                size_m = re.search(r'["\']?size["\']?\s*:\s*(\d+)', obj_str)
                items.append({
                    'slug': slug,
                    'original': raw_name,
                    'size': int(size_m.group(1)) if size_m else 0
                })

        for item in (items or []):
            slug = item.get('slug')
            name = item.get('original') or item.get('name') or slug
            if name:
                name = html_lib.unescape(str(name)).strip()
            if slug:
                files.append({
                    'name': name,
                    'url': f'https://{final_host}/f/{slug}',
                    'size': item.get('size', 0)
                })

    # 2. Fallback to HTML grid regex + ?page=N pagination (BunkrAlbum.java lines 210-260)
    if not files:
        # If we currently have ?advanced=1 html, fetch the regular page 1 without ?advanced=1
        curr_html = html
        if '?advanced=1' in target_url or 'window.albumFiles' in curr_html:
            try:
                base_url = f'https://{final_host}/a/{album_id}'
                p1_req = urllib.request.Request(base_url, headers={'User-Agent': USER_AGENT})
                with urllib.request.urlopen(p1_req, timeout=12) as p1_resp:
                    curr_html = p1_resp.read().decode('utf-8', errors='ignore')
            except Exception:
                pass

        seen = set()
        page = 1
        while True:
            links = re.findall(r'href=[\'"]([^\'"]+/[fvd]/[a-zA-Z0-9_-]+)[\'"]', curr_html)
            new_items = 0
            for l in links:
                if "file.slug" in l:
                    continue
                slug = l.rstrip('/').split('/')[-1]
                if slug and slug not in seen:
                    seen.add(slug)
                    new_items += 1
                    files.append({
                        'name': slug,
                        'url': f'https://{final_host}/f/{slug}'
                    })
            next_page = page + 1
            if new_items == 0 or f'page={next_page}' not in curr_html or page >= MAX_FOLDER_PAGES:
                break
            page = next_page
            try:
                p_req = urllib.request.Request(f'https://{final_host}/a/{album_id}?page={page}', headers={'User-Agent': USER_AGENT})
                with urllib.request.urlopen(p_req, timeout=12) as p_resp:
                    curr_html = p_resp.read().decode('utf-8', errors='ignore')
            except Exception:
                break

    if not files:
        return {'success': False, 'error': f'No downloadable files found in Bunkr album {album_id}'}

    return {'success': True, 'is_folder': True, 'title': title, 'files': files}

# FilesterMeFolder.findPasswordForm() also matches a submit labelled "Folder password",
# not just "Access Folder": some folders render the form without the password-form class.
# Scoped to <form> like JD's getFormByRegex so a stray label cannot fake a lock.
PASSWORD_FORM_RE = re.compile(r'<form[^>]*>(?:(?!</form>).)*?>\s*(?:Access\s*Folder|Folder\s*password)\s*<', re.DOTALL | re.IGNORECASE)

def has_password_form(html):
    return ('password-form' in html or 'Password Required' in html
            or bool(PASSWORD_FORM_RE.search(html)))

def resolve_filester(url):
    m = re.search(r'https?://(?:[\w.]+\.)?(filester\.[a-z]{2,6})/f/([a-fA-F0-9]{16})', url)
    if not m:
        return {'success': False, 'error': 'Not a Filester folder'}
    domain = m.group(1).lower()
    root_folder_id = m.group(2)

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    opener.addheaders = [('User-Agent', USER_AGENT)]

    passwords = get_candidate_passwords(url)
    active_password = None

    # BFS over root folder and any child /f/<16-hex> folders + ?page=N pagination (FilesterMeFolder.java lines 142-224)
    queue = [root_folder_id]
    visited_folders = set()
    seen_files = set()
    files = []
    root_title = None

    while queue and len(visited_folders) < 20:
        folder_id = queue.pop(0)
        if folder_id in visited_folders:
            continue
        visited_folders.add(folder_id)

        page = 1
        while page <= MAX_FOLDER_PAGES:
            page_url = f'https://{domain}/f/{folder_id}' + (f'?page={page}' if page > 1 else '')
            req = urllib.request.Request(page_url)
            try:
                with opener.open(req, timeout=12) as resp:
                    html = resp.read().decode('utf-8', errors='ignore')
            except Exception:
                break

            # Handle password protection on folder
            if has_password_form(html):
                nonce_m = re.search(r'name=["\']nonce["\']\s+value=["\']([^"\']+)["\']', html)
                action_m = re.search(r'action=["\']([^"\']+)["\']', html)
                if nonce_m and action_m and passwords:
                    nonce = nonce_m.group(1)
                    action_url = urllib.parse.urljoin(page_url, action_m.group(1))
                    for pw in passwords:
                        payload = f"{pw}|{int(time.time() * 1000)}|{nonce}"
                        encoded_pw = base64.b64encode(payload.encode('utf-8')).decode('ascii')
                        post_data = urllib.parse.urlencode({'nonce': nonce, 'password': encoded_pw}).encode('utf-8')
                        pw_req = urllib.request.Request(
                            action_url,
                            data=post_data,
                            headers={'Content-Type': 'application/x-www-form-urlencoded', 'Referer': page_url}
                        )
                        try:
                            with opener.open(pw_req, timeout=10) as pw_resp:
                                pw_html = pw_resp.read().decode('utf-8', errors='ignore')
                                if not has_password_form(pw_html):
                                    html = pw_html
                                    active_password = pw
                                    break
                        except Exception:
                            continue

                if has_password_form(html):
                    return {'success': False, 'error': 'Password required for this folder. Append #password=yourpassword or add to mpv/passwords.txt'}

            if not root_title:
                title_m = re.search(r'class="folder-title"[^>]*>\s*([^<]+)\s*</h1>', html)
                if not title_m:
                    title_m = re.search(r'>\s*([^<]*)\s*</h\d+>\s*<div[^>]*>\s*<span[^>]*>\s*Created', html)
                if not title_m:
                    # FilesterMeFolder.java:120 og:title fallback
                    title_m = re.search(r"""<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']""", html, re.IGNORECASE) or re.search(r"""<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']""", html, re.IGNORECASE)
                if not title_m:
                    title_m = re.search(r'<title>(.*?)</title>', html, re.IGNORECASE)
                if title_m:
                    root_title = html_lib.unescape(title_m.group(1).split('|')[0]).strip()

            matches = re.findall(r'downloadFile\([\'"]([a-zA-Z0-9]+)[\'"]\)', html)
            names = re.findall(r'data-name=[\'"]([^\'"]+)[\'"]', html)
            sizes = re.findall(r'data-size=[\'"](\d+)[\'"]', html)
            subfolders = re.findall(r'/f/([a-f0-9]{16})', html)

            new_items = 0
            for i, fid in enumerate(matches):
                if fid in seen_files:
                    continue
                seen_files.add(fid)
                new_items += 1
                fname = html_lib.unescape(names[i]).strip() if i < len(names) else fid
                fsize = int(sizes[i]) if i < len(sizes) else 0
                file_url = f'https://{domain}/d/{fid}'
                if active_password:
                    file_url += f'#password={active_password}'
                files.append({
                    'name': fname,
                    'url': file_url,
                    'size': fsize
                })

            for sf_id in subfolders:
                if sf_id not in visited_folders and sf_id not in queue:
                    queue.append(sf_id)
                    new_items += 1

            if new_items == 0 or f'page={page + 1}' not in html:
                break
            page += 1

    title = root_title or f'Filester Folder {root_folder_id}'
    return {'success': True, 'is_folder': True, 'title': title, 'files': files}

def b64_dec(data):
    data = data.replace('-', '+').replace('_', '/')
    return base64.b64decode(data + '=' * (-len(data) % 4))

def resolve_mega(url):
    if AES is None:
        return {'success': False, 'error': 'pycryptodome (Crypto.Cipher.AES) is required for Mega decryption'}

    m = re.search(r'mega\.(?:nz|co\.nz)/(?:folder/([a-zA-Z0-9_-]+)#([a-zA-Z0-9_-]+)(?:/folder/([a-zA-Z0-9_-]+))?|#F!([a-zA-Z0-9_-]+)!([a-zA-Z0-9_-]+))', url)
    if not m:
        return {'success': False, 'error': 'Not a Mega folder URL'}

    folder_id = m.group(1) or m.group(4)
    folder_key = m.group(2) or m.group(5)
    target_subfolder_id = m.group(3)

    try:
        master_key = b64_dec(folder_key)
    except Exception as e:
        return {'success': False, 'error': f'Failed to decode master key: {e}'}

    api_url = f'https://g.api.mega.co.nz/cs?id={int(time.time())}&n={folder_id}'
    payload = json.dumps([{'a': 'f', 'c': '1', 'r': '1', 'ca': 1}]).encode('utf-8')
    req = urllib.request.Request(api_url, data=payload, headers={'Content-Type': 'application/json', 'User-Agent': USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode('utf-8'))
    except Exception as e:
        return {'success': False, 'error': f'Failed to query Mega API: {e}'}

    if not isinstance(data, list) or not data or not isinstance(data[0], dict) or 'f' not in data[0]:
        err_code = data[0] if isinstance(data, list) and data and isinstance(data[0], int) else 'Invalid response'
        return {'success': False, 'error': f'Mega API error: {err_code}'}

    nodes = data[0].get('f', [])
    folder_title = f'Mega Folder {folder_id}'

    # Build allowed parent set if a specific /folder/<subFolderID> was requested (MegaNzFolder.java line 58)
    allowed_parents = None
    if target_subfolder_id:
        allowed_parents = {target_subfolder_id}
        added = True
        while added:
            added = False
            for n in nodes:
                if n.get('t') == 1 and n.get('p') in allowed_parents and n.get('h') not in allowed_parents:
                    allowed_parents.add(n.get('h'))
                    added = True

    # 1. Attempt to decrypt root folder node (h == folder_id or target_subfolder_id)
    target_root_h = target_subfolder_id or folder_id
    root_node = next((n for n in nodes if n.get('h') == target_root_h), None)
    if root_node and root_node.get('a'):
        try:
            k_str = root_node.get('k')
            dec_key = master_key
            if k_str and ':' in k_str:
                enc_k = b64_dec(k_str.split(':')[1])
                dec_key = AES.new(master_key, AES.MODE_ECB).decrypt(enc_k)
            enc_a = b64_dec(root_node['a'])
            dec_a = AES.new(dec_key, AES.MODE_CBC, iv=b'\x00' * 16).decrypt(enc_a)
            if b'MEGA{' in dec_a:
                raw = dec_a[dec_a.find(b'MEGA{') + 4:]
                closing = raw.rfind(b'}')
                if closing != -1:
                    meta = json.loads(raw[:closing + 1].decode('utf-8', 'ignore'))
                    name = meta.get('n')
                    if name:
                        folder_title = name
        except Exception:
            pass

    # 2. Fallback to child folder nodes (t == 1) if root title was not found
    if folder_title == f'Mega Folder {folder_id}':
        for n in nodes:
            if n.get('t') == 1:
                k_str = n.get('k')
                if k_str and ':' in k_str:
                    try:
                        enc_k = b64_dec(k_str.split(':')[1])
                        dec_k = AES.new(master_key, AES.MODE_ECB).decrypt(enc_k)
                        enc_a = b64_dec(n.get('a'))
                        dec_a = AES.new(dec_k, AES.MODE_CBC, iv=b'\x00' * 16).decrypt(enc_a)
                        if b'MEGA{' in dec_a:
                            raw = dec_a[dec_a.find(b'MEGA{') + 4:]
                            closing = raw.rfind(b'}')
                            if closing != -1:
                                meta = json.loads(raw[:closing + 1].decode('utf-8', 'ignore'))
                                name = meta.get('n')
                                if name:
                                    folder_title = name
                                    break
                    except Exception:
                        pass

    MEDIA_EXTS = {
        '.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.flv', '.m4v', '.wmv',
        '.mpg', '.mpeg', '.m4p', '.vob', '.m2ts', '.mts', '.ogv', '.3gp',
        '.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.mka', '.ape', '.wv'
    }
    all_files = []
    for n in nodes:
        if n.get('t') == 0:
            if allowed_parents is not None and n.get('p') not in allowed_parents:
                continue
            k_str = n.get('k')
            if not k_str or ':' not in k_str:
                continue
            try:
                enc_k = b64_dec(k_str.split(':')[1])
                dec_k = AES.new(master_key, AES.MODE_ECB).decrypt(enc_k)
                int_k = struct.unpack('>8I', dec_k)
                file_key = struct.pack('>4I', int_k[0] ^ int_k[4], int_k[1] ^ int_k[5], int_k[2] ^ int_k[6], int_k[3] ^ int_k[7])
                enc_a = b64_dec(n.get('a'))
                dec_a = AES.new(file_key, AES.MODE_CBC, iv=b'\x00' * 16).decrypt(enc_a)
                if b'MEGA{' in dec_a:
                    raw = dec_a[dec_a.find(b'MEGA{') + 4:]
                    closing = raw.rfind(b'}')
                    if closing != -1:
                        meta = json.loads(raw[:closing + 1].decode('utf-8', 'ignore'))
                        fname = meta.get('n', '')
                        fsize = n.get('s', 0)
                        node_id = n.get('h')
                        canonical_url = f'https://mega.nz/folder/{folder_id}#{folder_key}/file/{node_id}'
                        all_files.append({'name': fname, 'url': canonical_url, 'size': fsize})
            except Exception:
                pass

    media_files = [f for f in all_files if any(str(f['name']).lower().endswith(ext) for ext in MEDIA_EXTS)]
    selected_files = media_files if media_files else all_files

    def natural_sort_key(item):
        return [int(text) if text.isdigit() else text.lower() for text in re.split(r'(\d+)', item['name'])]

    selected_files.sort(key=natural_sort_key)

    return {'success': True, 'is_folder': True, 'title': folder_title, 'files': selected_files}

def resolve_cyberfile(url):
    m = re.match(r'^https?://(?:www\.)?(cyberfile\.(?:me|su))/(?:folder|shared)/([a-zA-Z0-9_-]+)', url, re.IGNORECASE)
    if not m:
        return {'success': False, 'error': 'Not a valid Cyberfile folder or shared URL'}

    domain = m.group(1).lower()
    folder_token = m.group(2)
    pass_m = re.search(r'[#&]password=([^&#]+)', url)
    folder_password = urllib.parse.unquote(pass_m.group(1)) if pass_m else None
    if not folder_password:
        c_pws = get_candidate_passwords(url)
        if c_pws:
            folder_password = c_pws[0]
    clean_url = url.split('#')[0]

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    opener.addheaders = [('User-Agent', USER_AGENT)]

    try:
        with opener.open(clean_url, timeout=15) as resp:
            initial_html = resp.read().decode('utf-8', 'ignore')
            final_url = resp.geturl()
    except Exception as e:
        return {'success': False, 'error': f'Failed to fetch Cyberfile page: {e}'}

    # Handle password-protected folder if password was supplied (CyberfileMeFolder.java lines 162-177)
    if 'name="folderPassword"' in initial_html and folder_password:
        pw_data = urllib.parse.urlencode({
            'submit_me': '1',
            'folderPassword': folder_password
        }).encode('utf-8')
        pw_req = urllib.request.Request(
            final_url,
            data=pw_data,
            headers={
                'User-Agent': USER_AGENT,
                'Content-Type': 'application/x-www-form-urlencoded',
                'Referer': final_url
            }
        )
        try:
            with opener.open(pw_req, timeout=15) as pw_resp:
                initial_html = pw_resp.read().decode('utf-8', 'ignore')
                final_url = pw_resp.geturl()
        except Exception:
            pass

    folder_id_m = re.search(r"loadImages\('folder',\s*'(\d+)'", initial_html)
    if folder_id_m:
        initial_page_type = 'folder'
        initial_node_id = folder_id_m.group(1)
    else:
        initial_page_type = 'nonaccountshared'
        initial_node_id = ''

    queue = [(initial_page_type, initial_node_id, '')]
    visited_nodes = set()
    seen_urls = set()
    all_files = []
    folder_title = None

    while queue and len(visited_nodes) < 30:
        page_type, node_id, folder_label = queue.pop(0)
        if node_id and node_id in visited_nodes:
            continue
        visited_nodes.add(node_id or '__root__')

        for page in range(1, MAX_FOLDER_PAGES + 1):
            post_data = urllib.parse.urlencode({
                'pageType': page_type,
                'nodeId': node_id,
                'perPage': '100',
                'filterOrderBy': '',
                'additionalParams[searchTerm]': '',
                'additionalParams[filterUploadedDateRange]': '',
                'pageStart': str(page)
            }).encode('utf-8')

            req = urllib.request.Request(
                f'https://{domain}/account/ajax/load_files',
                data=post_data,
                headers={
                    'User-Agent': USER_AGENT,
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Referer': final_url
                }
            )
            try:
                with opener.open(req, timeout=15) as resp2:
                    data = json.loads(resp2.read().decode('utf-8', 'ignore'))
            except Exception:
                break

            if not isinstance(data, dict):
                break

            raw_title = (data.get('page_title') or '').strip()
            if folder_label and (not folder_title or 'Shared Files' in folder_title):
                folder_title = folder_label
            elif raw_title and not folder_title:
                folder_title = html_lib.unescape(raw_title)

            inner_html = data.get('html') or ''
            if not inner_html:
                break

            snippets = re.findall(r'<div[^>]*(dttitle.*?)(?:</span></div>|</div></div>)', inner_html, re.DOTALL)
            new_on_page = 0
            for s in snippets:
                furl_m = re.search(r'dtfullurl\s*=\s*"(https?[^"]+)"', s)
                fname_m = re.search(r'dtfilename\s*=\s*"([^"]+)"', s)
                fsize_m = re.search(r'dtsizeraw\s*=\s*"(\d+)"', s)
                fid_m = re.search(r'fileId\s*=\s*"(\d+)"', s)
                if not furl_m or not fid_m:
                    continue
                furl = furl_m.group(1).strip()
                fid = fid_m.group(1).strip()
                if furl in seen_urls:
                    continue
                seen_urls.add(furl)
                new_on_page += 1
                fname = html_lib.unescape(fname_m.group(1)).strip() if fname_m else fid
                fsize = int(fsize_m.group(1)) if fsize_m else 0
                canonical_url = f'{furl}#fileId={fid}'
                if folder_password:
                    canonical_url += f'&password={urllib.parse.quote(folder_password)}'
                all_files.append({
                    'name': fname,
                    'url': canonical_url,
                    'size': fsize
                })

            subfolders_on_page = 0
            for sub_m in re.finditer(r'folderId="(\d+)"[^>]*>.*?<span class="filename">([^<]+)</span>', inner_html, re.DOTALL):
                subfolders_on_page += 1
                sub_id = sub_m.group(1)
                sub_name = html_lib.unescape(sub_m.group(2)).strip()
                if sub_id not in visited_nodes:
                    queue.append((page_type, sub_id, sub_name))

            total_pages_m = re.search(r'id=["\']rspTotalPages["\']\s+value=["\'](\d+)["\']', inner_html)
            max_pages = max(1, int(total_pages_m.group(1))) if total_pages_m else MAX_FOLDER_PAGES
            if page >= max_pages or (new_on_page == 0 and subfolders_on_page == 0):
                break

    if not folder_title:
        folder_title = f'Cyberfile {folder_token}'

    MEDIA_EXTS = {
        '.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.flv', '.m4v', '.wmv',
        '.mpg', '.mpeg', '.m4p', '.vob', '.m2ts', '.mts', '.ogv', '.3gp',
        '.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.mka', '.ape', '.wv'
    }
    media_files = [f for f in all_files if any(str(f['name']).lower().endswith(ext) for ext in MEDIA_EXTS)]
    selected_files = media_files if media_files else all_files

    def natural_sort_key(item):
        return [int(text) if text.isdigit() else text.lower() for text in re.split(r'(\d+)', item['name'])]

    selected_files.sort(key=natural_sort_key)
    if not selected_files:
        return {'success': False, 'error': 'No files found in Cyberfile folder'}

    return {'success': True, 'is_folder': True, 'title': folder_title, 'files': selected_files}

TURBOCR_DOMAINS_RE = r'(?:turbo\.cr|turbovid\.cr|saint\.to|saint2\.su|saint2\.cr)'

def resolve_turbocr(url):
    m = re.search(rf'https?://(?:www\.)?{TURBOCR_DOMAINS_RE}/a/([a-zA-Z0-9\-_]+)', url, re.IGNORECASE)
    if not m:
        return {'success': False, 'error': 'Not a valid turbo.cr album URL'}
    domain = urllib.parse.urlparse(url).netloc.lower()
    domain = domain.removeprefix('www.')
    album_id = m.group(1)

    target_url = f'https://{domain}/a/{album_id}'
    req = urllib.request.Request(target_url, headers={'User-Agent': USER_AGENT, 'Referer': f'https://{domain}/'})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            html = resp.read().decode('utf-8', errors='ignore')
    except Exception as e:
        return {'success': False, 'error': f'Failed to fetch turbo.cr album: {e}'}

    title_m = re.search(r'<title>([^<]+?)(?:\s*[-—|]\s*turbo\.cr|\s*-\s*Saint Video Hosting)?</title>', html, re.IGNORECASE)
    title = html_lib.unescape(title_m.group(1)).strip() if title_m else f'turbo.cr Album {album_id}'

    files = []
    # 1. Look for const FILES = [ ... ]; (SaintToFolder.java lines 148-175)
    json_m = re.search(r'const\s+FILES\s*=\s*(\[.*?\])(?:\s*;|\s*</script>|\s*[\r\n])', html, re.DOTALL)
    if json_m:
        try:
            raw_json = re.sub(r',\s*\]', ']', json_m.group(1))
            raw_json = re.sub(r'([{\s,])(\w+):', r'\1"\2":', raw_json)
            items = json.loads(raw_json)
            for item in items:
                fid = item.get('id')
                name = html_lib.unescape(item.get('name') or f'{fid}.mp4').strip()
                size = item.get('size', 0)
                if fid:
                    files.append({
                        'name': name,
                        'url': f'https://{domain}/v/{fid}',
                        'size': size
                    })
        except Exception:
            pass

    # 2. Fallback to HTML grid (SaintToFolder.java lines 177-208)
    # Scoped per-tag extraction prevents attribute misalignment from container elements
    if not files:
        seen = set()
        for card in re.finditer(r'<[^>]+data-id=["\']([a-zA-Z0-9\-_]+)["\'][^>]*>', html):
            tag = card.group(0)
            fid = card.group(1)
            if fid in seen:
                continue
            name_m = re.search(r'data-name=["\']([^"\']+)["\']', tag)
            size_m = re.search(r'data-size=["\'](\d+)["\']', tag)
            if not name_m and not size_m:
                continue  # skip containers without file attributes
            seen.add(fid)
            fname = html_lib.unescape(name_m.group(1)).strip() if name_m else f'{fid}.mp4'
            fsize = int(size_m.group(1)) if size_m else 0
            files.append({
                'name': fname,
                'url': f'https://{domain}/v/{fid}',
                'size': fsize
            })

    if not files:
        return {'success': False, 'error': 'No files found in turbo.cr album'}

    return {'success': True, 'is_folder': True, 'title': title, 'files': files}

def resolve_alldebrid(url):
    m = re.search(r'alldebrid\.(?:com|fr|org|it|de|es)/getMagnet/(\d+)', url, re.IGNORECASE)
    if not m:
        return {'success': False, 'error': 'Invalid AllDebrid magnet URL'}
    magnet_id = m.group(1)

    def parse_api_key(text):
        if not text:
            return ''
        lines = [line.strip() for line in text.splitlines() if line.strip() and not line.strip().startswith('#')]
        for line in lines:
            m = re.match(r'^(?:ACCOUNT_?|KEY_?)?(?:A|1)\s*=\s*([A-Za-z0-9]{20})', line, re.IGNORECASE)
            if m:
                return m.group(1)
        for line in lines:
            m = re.match(r'^([A-Za-z0-9]{20})$', line)
            if m:
                return m.group(1)
        m = re.search(r'[A-Za-z0-9]{20}', text)
        return m.group(0) if m else ''

    api_key_candidates = [
        r'E:\dl\Programs\bin\alldebrid_key.txt',
        os.path.join(os.environ.get('APPDATA', ''), r'mpv\alldebrid_key.txt'),
        os.path.join(os.path.dirname(__file__), '..', 'alldebrid_key.txt')
    ]
    api_key = ''
    for p in api_key_candidates:
        if os.path.isfile(p):
            try:
                with open(p, 'r', encoding='utf-8') as f:
                    api_key = parse_api_key(f.read())
                    if api_key:
                        break
            except Exception:
                pass
    if not api_key:
        api_key = parse_api_key(os.environ.get('ALLDEBRID_API_KEY', '').strip())
    if not api_key:
        return {'success': False, 'error': 'No AllDebrid API key found in E:\\dl\\Programs\\bin\\alldebrid_key.txt or APPDATA\\mpv'}

    req = urllib.request.Request(
        f'https://api.alldebrid.com/v4.1/magnet/status?agent=mpv&id={magnet_id}',
        headers={
            'Authorization': f'Bearer {api_key}',
            'User-Agent': 'mpv-folder-resolver/1.0'
        }
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode('utf-8'))
    except Exception as e:
        return {'success': False, 'error': f'Failed to fetch AllDebrid magnet status: {e}'}

    if data.get('status') != 'success':
        err = data.get('error', {})
        return {'success': False, 'error': f"AllDebrid error: {err.get('message', 'Unknown error')}"}

    magnet = data.get('data', {}).get('magnets', {})
    torrent_name = magnet.get('filename') or f'Magnet {magnet_id}'
    status_code = magnet.get('statusCode')
    status_text = magnet.get('status', 'Unknown')

    if status_code is not None and status_code != 4:
        return {
            'success': False,
            'error': f'AllDebrid torrent is not ready yet (Status: {status_text}, Code: {status_code}). Please wait for download to finish on AllDebrid.'
        }

    files_tree = magnet.get('files', [])

    MEDIA_EXTS = {
        '.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.flv', '.m4v', '.wmv',
        '.mpg', '.mpeg', '.m4p', '.vob', '.m2ts', '.mts', '.ogv', '.3gp',
        '.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.mka', '.ape', '.wv'
    }

    # Prefer local WebDAV drives (W:, X: from Stream-Drive.ps1) for smooth streaming without AllDebrid 16-request rate limit
    webdav_drives = [d for d in [r'W:\magnets', r'X:\magnets'] if os.path.isdir(d)]
    refreshed_rc = False

    def refresh_rclone_magnet(name):
        for port in [5572, 5573]:
            try:
                rc_req = urllib.request.Request(
                    f'http://127.0.0.1:{port}/vfs/refresh',
                    data=json.dumps({'dir': f'magnets/{name}'}).encode('utf-8'),
                    headers={'Content-Type': 'application/json'}
                )
                with urllib.request.urlopen(rc_req, timeout=3):
                    pass
            except Exception:
                pass

    files = []
    def crawl(items, rel_dir=''):
        nonlocal refreshed_rc
        if isinstance(items, list):
            for it in items:
                crawl(it, rel_dir)
        elif isinstance(items, dict):
            url = items.get('l')
            name = items.get('n', 'Unknown')
            if url:
                ext = os.path.splitext(name)[1].lower()
                if ext in MEDIA_EXTS:
                    play_url = url
                    rel_file = os.path.join(rel_dir, name) if rel_dir else name
                    # Check if stream file is reachable via mounted WebDAV drive
                    for wd in webdav_drives:
                        candidate = os.path.join(wd, torrent_name, rel_file)
                        if not os.path.exists(candidate) and not refreshed_rc:
                            # If recently uploaded via userscript, poke rclone RC to bypass 30s cache delay
                            refresh_rclone_magnet(torrent_name)
                            refreshed_rc = True
                        if os.path.exists(candidate):
                            play_url = candidate
                            break
                        candidate_direct = os.path.join(wd, rel_file)
                        if os.path.exists(candidate_direct):
                            play_url = candidate_direct
                            break
                    files.append({
                        'name': name,
                        'url': play_url,
                        'size': items.get('s', 0)
                    })
            if items.get('e'):
                sub_dir = os.path.join(rel_dir, name) if (rel_dir or name != torrent_name) else rel_dir
                crawl(items.get('e'), sub_dir)

    crawl(files_tree)
    if not files:
        return {'success': False, 'error': 'No playable media files found in AllDebrid magnet'}

    def natural_sort_key(item):
        s = item['name']
        return [int(text) if text.isdigit() else text.lower() for text in re.split(r'(\d+)', s)]

    files.sort(key=natural_sort_key)
    return {'success': True, 'is_folder': True, 'title': torrent_name, 'files': files}

PLAYLIST_KEEP = 3          # keep the newest few for debugging, delete the rest
PLAYLIST_MAX_AGE = 24 * 60 * 60


def resolve_fileditch_album(url):
    """fileditchalbums.st/<10-char id> -> its cards, following ?p=N (decrypter/FileDitchAlbumsFolder.java).

    The cards link to fileditchvids.st pages, which fileditch-resolver.lua resolves per item.
    """
    m = re.search(r'https?://(?:www\.)?fileditchalbums\.st/([a-z0-9]{10})(?:[/?#]|$)', url, re.IGNORECASE)
    if not m:
        return {'success': False, 'error': 'Not a valid FileDitch album URL'}
    album_id = m.group(1)
    album_url = f'https://fileditchalbums.st/{album_id}'
    title, files, seen = None, [], set()
    for page in range(1, MAX_FOLDER_PAGES + 1):
        page_url = album_url if page == 1 else f'{album_url}?p={page}'
        req = urllib.request.Request(page_url, headers={'User-Agent': USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                html = resp.read().decode('utf-8', errors='ignore')
        except urllib.error.HTTPError as e:
            if e.code == 404 and page == 1:
                return {'success': False, 'error': 'FileDitch album not found (HTTP 404)'}
            return {'success': False, 'error': f'Failed to fetch FileDitch album page {page}: HTTP {e.code}'}
        except Exception as e:
            return {'success': False, 'error': f'Failed to fetch FileDitch album page {page}: {e}'}
        if title is None:
            title_m = re.search(r'<h1 class="title"[^>]*>\s*([^<]+)', html)
            title = html_lib.unescape(title_m.group(1)).strip() if title_m else f'FileDitch Album {album_id}'
        new_items = 0
        for card in re.findall(r'<article class="card"[^>]*>(.*?)</article>', html, re.DOTALL):
            link_m = re.search(r'<a class="name"[^>]*href="([^"]+)"[^>]*>([^<]*)</a>', card)
            if not link_m:
                continue
            item_url = html_lib.unescape(link_m.group(1))
            if item_url in seen or not item_url.startswith('https://'):
                continue
            seen.add(item_url)
            new_items += 1
            name = html_lib.unescape(link_m.group(2)).strip() or urllib.parse.unquote(item_url.rsplit('/', 1)[-1])
            files.append({'name': name, 'url': item_url})
        # A page with nothing new means broken parsing or a repeated page: stop, like JD's fail-safe.
        if new_items == 0 or not re.search(rf'href="[^"]*[?&]p={page + 1}"', html):
            break
    if not files:
        return {'success': False, 'error': 'No files found in FileDitch album'}
    return {'success': True, 'is_folder': True, 'title': title, 'files': files}

def _prune_playlists(base_dir):
    """Delete stale temp_folder_*.m3u8 files: nothing else ever removed them (46 had piled up)."""
    try:
        now = time.time()
        found = []
        for entry in os.scandir(base_dir):
            if entry.is_file() and entry.name.startswith('temp_folder_') and entry.name.endswith('.m3u8'):
                found.append(entry)
        found.sort(key=lambda e: e.stat().st_mtime, reverse=True)
        for index, entry in enumerate(found):
            try:
                if index >= PLAYLIST_KEEP or now - entry.stat().st_mtime > PLAYLIST_MAX_AGE:
                    os.unlink(entry.path)
            except OSError:
                pass
    except OSError:
        pass


def _m3u8_text(value):
    """One playlist line: no CR/LF can survive, or an entry could inject a URL."""
    return str(value or '').replace('\r', ' ').replace('\n', ' ').strip()


def write_m3u8(playlist_info, output_path=None):
    if not output_path:
        base_dir = os.path.join(os.environ.get('APPDATA', ''), 'mpv') if os.environ.get('APPDATA') else tempfile.gettempdir()
        if not os.path.isdir(base_dir):
            base_dir = tempfile.gettempdir()
        _prune_playlists(base_dir)
        output_path = os.path.join(base_dir, f'temp_folder_{int(time.time())}_{os.getpid()}.m3u8')

    with open(output_path, 'w', encoding='utf-8') as f:
        f.write('#EXTM3U\n')
        folder_title = playlist_info.get('title', 'Folder Playlist')
        f.write(f'#PLAYLIST:{folder_title}\n')
        for item in playlist_info.get('files', []):
            name = _m3u8_text(item.get('name', 'Unknown')) or 'Unknown'
            url = _m3u8_text(item.get('url', ''))
            if not url:
                continue
            f.write(f'#EXTINF:-1,{name}\n')
            f.write(f'{url}\n')

    return output_path

def main():
    if len(sys.argv) < 2:
        print(json.dumps({'success': False, 'error': 'No URL provided'}))
        sys.exit(1)

    url = sys.argv[1].strip()
    out_playlist = sys.argv[2].strip() if len(sys.argv) > 2 else None

    def _dispatch():
        if re.search(PIXELDRAIN_DOMAINS_RE, url, re.IGNORECASE):
            return resolve_pixeldrain(url)
        if 'gofile.io' in url:
            return resolve_gofile(url)
        if 'bunkr.' in url or 'bunkrr.' in url:
            return resolve_bunkr(url)
        if 'filester.' in url:
            return resolve_filester(url)
        if 'mega.nz' in url or 'mega.co.nz' in url:
            return resolve_mega(url)
        if 'cyberfile.me' in url or 'cyberfile.su' in url:
            return resolve_cyberfile(url)
        if re.search(TURBOCR_DOMAINS_RE, url, re.IGNORECASE) and '/a/' in url:
            return resolve_turbocr(url)
        if 'fileditchalbums.st' in url.lower():
            return resolve_fileditch_album(url)
        if '/getmagnet/' in url.lower():
            return resolve_alldebrid(url)
        return {'success': False, 'error': f'Unsupported folder hoster: {url}'}

    result = run_with_deadline(_dispatch, 180, 'Folder resolver')

    if result.get('success') and result.get('files'):
        filtered = [
            f for f in result['files']
            if not is_archive_name(f.get('name', ''))
            and not is_archive_name(urllib.parse.urlparse(f.get('url', '')).path)
        ]
        if not filtered:
            result = {'success': False, 'error': 'No playable files found (only compressed archives)'}
        else:
            result['files'] = filtered

    if result.get('success') and result.get('is_folder') and result.get('files'):
        m3u_file = write_m3u8(result, out_playlist)
        result['playlist_file'] = m3u_file
        result['count'] = len(result['files'])

    print(json.dumps(result))

if __name__ == '__main__':
    main()
