"""Cyberdrop single-file resolver (/e/<id>, /f/<id>) -> signed CDN stream.

Mirrors JDownloader's hoster/CyberdropMe.java: api/file/info/<id> gives name, size and an
auth_url; the auth_url returns {"url": signed CDN link}. Stdlib only.
"""

import io
import json
import os
import re
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _deadline import run as run_with_deadline

if isinstance(sys.stdout, io.TextIOWrapper):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
MAIN_DOMAIN = 'cyberdrop.cr'  # CyberdropMeAlbum.MAIN_CYBERDROP_DOMAIN; old domains redirect here
FILE_RE = re.compile(r'^https?://(?:www\.)?cyberdrop\.(?:cr|me|to|cc|ch)/(?:e|f)/([A-Za-z0-9]+)', re.IGNORECASE)


def _get_json(url, referer):
    req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Referer': referer})
    with urllib.request.urlopen(req, timeout=15) as resp:
        body = resp.read().decode('utf-8', errors='replace')
    if not body.lstrip().startswith('{'):
        raise ValueError('API did not return JSON')
    return json.loads(body)


def resolve(url):
    m = FILE_RE.match(url or '')
    if not m:
        return {'success': False, 'error': 'Not a Cyberdrop file URL (/e/<id> or /f/<id>)'}
    file_id = m.group(1)
    referer = f'https://{MAIN_DOMAIN}/e/{file_id}'
    api = f'https://api.{MAIN_DOMAIN}/api/file'
    try:
        info = _get_json(f'{api}/info/{file_id}', referer)
        auth_url = info.get('auth_url')
        if not auth_url:
            return {'success': False, 'error': 'No auth_url in file info'}
        # Only follow the auth URL on Cyberdrop's own API host.
        if not re.match(rf'^https://api\.{re.escape(MAIN_DOMAIN)}/', auth_url):
            return {'success': False, 'error': f'Unexpected auth_url host: {auth_url}'}
        direct = _get_json(auth_url, referer).get('url')
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {'success': False, 'error': 'File not found (HTTP 404)'}
        if e.code == 403:
            return {'success': False, 'error': 'Cyberdrop API refused (HTTP 403, too many connections?)'}
        return {'success': False, 'error': f'HTTP Error {e.code}: {e.reason}'}
    except Exception as e:
        return {'success': False, 'error': f'Request failed: {e}'}
    if not direct or not str(direct).startswith('https://'):
        return {'success': False, 'error': 'No direct URL in auth response'}
    return {'success': True, 'url': direct, 'name': info.get('name') or file_id, 'size': info.get('size'),
            'referer': referer}


def cli(target):
    """Shared entry point for the script and the frozen resolver bundle."""
    return run_with_deadline(lambda: resolve(target), 30, 'Cyberdrop resolver')


if __name__ == '__main__':
    assert FILE_RE.match('https://cyberdrop.me/f/AbC123') and not FILE_RE.match('https://cyberdrop.cr/a/AbC123')
    target = sys.argv[1] if len(sys.argv) > 1 else 'https://cyberdrop.cr/e/yTF7SuEwLJsTy'
    print(json.dumps(cli(target)))
