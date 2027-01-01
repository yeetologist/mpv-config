/**
 * Multi-site folder / album / playlist resolver for mpv.
 * Supports: Pixeldrain (cdn.pixeldrain.eu.cc), Gofile, Bunkr, Filester, Mega (node:crypto AES),
 * Cyberfile, Turbo.cr/Saint, FileDitch albums, and AllDebrid magnets.
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import '../lib/env.ts';
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

const MAX_FOLDER_PAGES = 200;
const PLAYLIST_KEEP = 3;
const PLAYLIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const ARCHIVE_EXTS = new Set([
    '.zip',
    '.rar',
    '.7z',
    '.tar',
    '.gz',
    '.bz2',
    '.xz',
    '.zst',
    '.lz',
    '.lzma',
    '.tgz',
    '.tbz',
    '.tbz2',
    '.txz',
    '.tzst',
    '.cab',
    '.iso',
    '.ace',
    '.arj',
    '.lzh',
    '.lha',
    '.rev',
    '.par',
    '.par2',
]);
const SPLIT_ARCHIVE_RE = /\.(?:r\d{2,3}|z\d{2,3}|(?:7z|zip|rar)\.\d{3}|part\d+\.rar|\d{3})$/i;

const MEDIA_EXTS = new Set([
    '.mp4',
    '.mkv',
    '.avi',
    '.mov',
    '.webm',
    '.ts',
    '.flv',
    '.m4v',
    '.wmv',
    '.mpg',
    '.mpeg',
    '.m4p',
    '.vob',
    '.m2ts',
    '.mts',
    '.ogv',
    '.3gp',
    '.mp3',
    '.flac',
    '.m4a',
    '.aac',
    '.wav',
    '.ogg',
    '.opus',
    '.mka',
    '.ape',
    '.wv',
]);

// >>> JD-SYNC: bunkr (generated from decrypter/BunkrAlbum.java; run helpers/jd_sync.ts --apply)
export const MAIN_BUNKR_DOMAIN = 'bunkr.si';
export const BUNKR_ALBUM_DOMAINS = new Set([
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
]);
export const DEAD_BUNKR_DOMAINS = new Set([
    'bunkr.black',
    'bunkr.is',
    'bunkr.la',
    'bunkr.ru',
    'bunkr.se',
    'bunkr.su',
    'bunkrr.su',
]);
// <<< JD-SYNC: bunkr

// >>> JD-SYNC: pixeldrain (generated from hoster/PixeldrainCom.java; run helpers/jd_sync.ts --apply)
// eu.cc is this setup's own 6 GB-limit mirror, not a JDownloader domain
export const PIXELDRAIN_DOMAINS_RE =
    '(?:pixeldra\\.in|pixeldrain\\.biz|pixeldrain\\.com|pixeldrain\\.dev|pixeldrain\\.net|pixeldrain\\.nl|pixeldrain\\.tech|pixeldrain\\.eu\\.cc)';
// <<< JD-SYNC: pixeldrain

const TURBOCR_DOMAINS_RE = '(?:turbo\\.cr|turbovid\\.cr|saint\\.to|saint2\\.su|saint2\\.cr)';
const PASSWORD_FORM_RE = /<form[^>]*>(?:(?!<\/form>)[\s\S])*?>\s*(?:Access\s*Folder|Folder\s*password)\s*</i;

interface FolderFileItem {
    name: string;
    url: string;
    size?: number;
}

interface FolderResult extends ResolverResult {
    is_folder?: boolean;
    title?: string;
    files?: FolderFileItem[];
    token?: string;
    playlist_file?: string;
    count?: number;
}

function isArchiveName(value: string | null | undefined): boolean {
    const text = String(value ?? '').trim();
    if (!text) return false;
    let lower = text.split('?')[0].split('#')[0];
    try {
        lower = decodeURIComponent(lower);
    } catch {
        // ignore
    }
    lower = lower.toLowerCase();
    return ARCHIVE_EXTS.has(extname(lower)) || SPLIT_ARCHIVE_RE.test(lower);
}

function isDir(p: string): boolean {
    try {
        return statSync(p).isDirectory();
    } catch {
        return false;
    }
}

function naturalCompare(a: string, b: string): number {
    const pa = a.split(/(\d+)/);
    const pb = b.split(/(\d+)/);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const sa = pa[i] ?? '';
        const sb = pb[i] ?? '';
        const na = /^\d+$/.test(sa) ? Number.parseInt(sa, 10) : null;
        const nb = /^\d+$/.test(sb) ? Number.parseInt(sb, 10) : null;
        if (na !== null && nb !== null) {
            if (na !== nb) return na - nb;
        } else {
            const cmp = sa.toLowerCase().localeCompare(sb.toLowerCase());
            if (cmp !== 0) return cmp;
        }
    }
    return 0;
}

function getCandidatePasswords(url: string): string[] {
    const passwords: string[] = [];
    const m = /[#&]password=([^&#]+)/i.exec(url);
    if (m) {
        passwords.push(decodeURIComponent(m[1]));
    } else {
        try {
            const frag = new URL(url).hash.replace(/^#/, '');
            if (frag && !frag.startsWith('fileId=') && !frag.startsWith('mpv') && !frag.startsWith('accountToken=')) {
                passwords.push(decodeURIComponent(frag));
            }
        } catch {
            // ignore
        }
    }

    const pwFile = join(process.env.APPDATA || '', 'mpv', 'passwords.txt');
    if (existsSync(pwFile)) {
        try {
            for (const rawLine of readFileSync(pwFile, 'utf8').split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line || line.startsWith('#')) continue;
                const colon = line.indexOf(':');
                if (colon !== -1) {
                    const prefix = line.slice(0, colon);
                    const pw = line.slice(colon + 1).trim();
                    if (url.toLowerCase().includes(prefix.toLowerCase())) passwords.push(pw);
                } else {
                    passwords.push(line);
                }
            }
        } catch {
            // ignore
        }
    }
    return Array.from(new Set(passwords));
}

function sha256Hex(input: string): string {
    return createHash('sha256').update(input, 'utf8').digest('hex');
}

// --- Pixeldrain (cdn.pixeldrain.eu.cc is non-negotiable) ---
async function resolvePixeldrain(url: string): Promise<FolderResult> {
    const listMatch = new RegExp(
        `${PIXELDRAIN_DOMAINS_RE}/(?:l|api/list)/([a-zA-Z0-9_-]+)(?:(?:\\?embed)?#item=(\\d+))?`,
    ).exec(url);
    const fsMatch = new RegExp(`${PIXELDRAIN_DOMAINS_RE}/(?:d|filesystem|api/filesystem)/([a-zA-Z0-9_/\\-.%]+)`).exec(
        url,
    );

    if (listMatch) {
        const listId = listMatch[1];
        const targetIdx = listMatch[2] !== undefined ? Number.parseInt(listMatch[2], 10) : null;
        const resp = await fetchWithTimeout(`https://pixeldrain.com/api/list/${listId}`, {
            headers: { 'User-Agent': 'JDownloader' },
            timeoutMs: 12000,
        });
        if (!resp.ok) return { success: false, error: `Pixeldrain API HTTP ${resp.status}` };
        const data = (await resp.json()) as {
            title?: string;
            files?: Array<{ id?: string; name?: string; size?: number }>;
        };
        const title = data.title || `Pixeldrain List ${listId}`;
        const files: FolderFileItem[] = [];
        for (const [idx, f] of (data.files ?? []).entries()) {
            if (targetIdx !== null && idx !== targetIdx) continue;
            const fid = f.id;
            if (!fid) continue;
            files.push({
                name: f.name || fid,
                url: `https://cdn.pixeldrain.eu.cc/${fid}`,
                size: f.size ?? 0,
            });
        }
        if (targetIdx !== null && files.length === 1) {
            return { success: true, is_folder: false, title: files[0].name, files };
        }
        return { success: true, is_folder: true, title, files };
    }

    if (fsMatch) {
        const rawPath = fsMatch[1].split('?')[0].split('#')[0].replace(/\/+$/, '');
        const queue = [rawPath];
        const visited = new Set<string>();
        const files: FolderFileItem[] = [];
        let rootTitle: string | null = null;
        let lookForSingle = false;

        while (queue.length > 0 && visited.size < 25) {
            const currPath = queue.shift();
            if (currPath === undefined) break;
            if (visited.has(currPath)) continue;
            visited.add(currPath);

            let data: {
                children?: Array<{ type?: string; path?: string; name?: string; file_size?: number }>;
                path?: Array<{ type?: string; path?: string; name?: string; file_size?: number }>;
            };
            try {
                const resp = await fetchWithTimeout(`https://pixeldrain.com/api/filesystem/${currPath}?stat`, {
                    headers: { 'User-Agent': 'JDownloader' },
                    timeoutMs: 12000,
                });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                data = (await resp.json()) as typeof data;
            } catch (err) {
                if (files.length === 0) {
                    return {
                        success: false,
                        error: `Failed to query Pixeldrain filesystem: ${err instanceof Error ? err.message : String(err)}`,
                    };
                }
                break;
            }

            const children = data.children ?? [];
            const pathList = data.path ?? [];
            if (!rootTitle && pathList.length > 0) {
                rootTitle = pathList[pathList.length - 1].name || currPath.split('/').pop() || null;
            }
            lookForSingle = children.length === 0 && pathList.length > 0;
            const items = lookForSingle ? pathList : children;

            for (const item of items) {
                const itype = (item.type ?? '').toLowerCase();
                const ipath = item.path ?? '';
                if (itype === 'file') {
                    if (lookForSingle && !currPath.endsWith(ipath.replace(/^\/+/, ''))) continue;
                    const fname = item.name || ipath.split('/').pop() || 'file';
                    const encodedPath = ipath
                        .replace(/^\/+/, '')
                        .split('/')
                        .map((seg) => encodeURIComponent(seg))
                        .join('/');
                    files.push({
                        name: fname,
                        url: `https://cdn.pixeldrain.eu.cc/d/${encodedPath}`,
                        size: item.file_size ?? 0,
                    });
                } else if (itype === 'dir' && !lookForSingle) {
                    const subPath = ipath.replace(/^\/+/, '');
                    if (subPath && !visited.has(subPath)) queue.push(subPath);
                }
            }
        }

        const title = rootTitle || rawPath.split('/').pop() || 'Pixeldrain Folder';
        if (files.length === 1 && lookForSingle) {
            return { success: true, is_folder: false, title: files[0].name, files };
        }
        return { success: true, is_folder: true, title, files };
    }

    return { success: false, error: 'Not a Pixeldrain folder/list' };
}

// --- Gofile ---
async function resolveGofile(url: string): Promise<FolderResult> {
    const m = /gofile\.io\/(?:#download#|\?c=|d\/)([a-zA-Z0-9_-]+)/.exec(url);
    if (!m) return { success: false, error: 'Invalid Gofile URL' };
    const rootId = m[1];
    const targetFileM = /[#&]file=([a-fA-F0-9-]+)/.exec(url);
    const targetFileId = targetFileM ? targetFileM[1] : null;

    const passM = /[#&]password=([^&#]+)/.exec(url);
    let passwordHash = passM ? sha256Hex(decodeURIComponent(passM[1])) : null;
    if (!passwordHash) {
        const cPws = getCandidatePasswords(url);
        if (cPws.length > 0) passwordHash = sha256Hex(cPws[0]);
    }

    const ua = 'JDownloader<->Gofile';
    const r1 = await fetchWithTimeout('https://api.gofile.io/accounts', {
        method: 'POST',
        body: '{}',
        headers: {
            'User-Agent': ua,
            'Content-Type': 'application/json',
            Origin: 'https://gofile.io',
            Referer: 'https://gofile.io',
        },
        timeoutMs: 10000,
    });
    const token = ((await r1.json()) as { data?: { token?: string } }).data?.token;
    if (!token) return { success: false, error: 'Failed to obtain Gofile guest token' };

    const timeBlock = Math.floor(Date.now() / 1000 / 14400);
    const wt = sha256Hex(`${ua}::::${token}::${timeBlock}::9844d94d963d30`);

    const queue = [rootId];
    const visited = new Set<string>();
    const files: FolderFileItem[] = [];
    let rootTitle: string | null = null;
    let isSingleFile = false;

    while (queue.length > 0 && visited.size < 20) {
        const contentId = queue.shift();
        if (contentId === undefined) break;
        if (visited.has(contentId)) continue;
        visited.add(contentId);

        let query = `contentId=${encodeURIComponent(contentId)}`;
        if (passwordHash) query += `&password=${passwordHash}`;

        let res: {
            status?: string;
            data?: {
                canAccess?: boolean;
                type?: string;
                name?: string;
                link?: string;
                directLink?: string;
                size?: number;
                children?: Record<
                    string,
                    {
                        id?: string;
                        code?: string;
                        type?: string;
                        name?: string;
                        link?: string;
                        directLink?: string;
                        size?: number;
                    }
                >;
            };
        };
        try {
            const r2 = await fetchWithTimeout(`https://api.gofile.io/contents/${contentId}?${query}`, {
                headers: {
                    'User-Agent': ua,
                    Authorization: `Bearer ${token}`,
                    'X-Website-Token': wt,
                    Cookie: `accountToken=${token}`,
                    Origin: 'https://gofile.io',
                    Referer: 'https://gofile.io',
                },
                timeoutMs: 12000,
            });
            res = (await r2.json()) as typeof res;
        } catch {
            break;
        }

        const status = String(res.status ?? '');
        if (status === 'error-notPremium') {
            return { success: false, error: 'Gofile: premium account required for this link' };
        }
        if (status !== 'ok') {
            if (files.length === 0) {
                const pwNeeded = status.toLowerCase().includes('password');
                return {
                    success: false,
                    ...(pwNeeded ? { password_required: true } : {}),
                    error: `Gofile status: ${status}`,
                };
            }
            break;
        }

        const data = res.data ?? {};
        if (data.canAccess === false) {
            return {
                success: false,
                error: 'Gofile: private link - requires an account that owns or was granted access',
            };
        }
        if (!rootTitle) rootTitle = data.name || `Gofile ${rootId}`;

        if (data.type === 'folder' && data.children) {
            for (const [cid, child] of Object.entries(data.children)) {
                const ctype = (child.type ?? '').toLowerCase();
                if (ctype === 'file') {
                    if (targetFileId && cid !== targetFileId && child.id !== targetFileId) continue;
                    const clink = child.link || child.directLink;
                    if (clink) {
                        const sep = clink.includes('?') ? '&' : '?';
                        files.push({
                            name: child.name || cid,
                            url: `${clink}${sep}accountToken=${token}#accountToken=${token}`,
                            size: child.size ?? 0,
                        });
                    }
                } else if (ctype === 'folder' && !targetFileId) {
                    const subCode = child.code || child.id;
                    if (subCode && !visited.has(subCode)) queue.push(subCode);
                }
            }
        } else if (data.type === 'file') {
            isSingleFile = true;
            const link = data.link || data.directLink;
            if (link) {
                const sep = link.includes('?') ? '&' : '?';
                files.push({
                    name: rootTitle,
                    url: `${link}${sep}accountToken=${token}#accountToken=${token}`,
                    size: data.size ?? 0,
                });
            }
        }
    }

    if (files.length === 0) return { success: false, error: 'No downloadable files found in Gofile link' };
    if (isSingleFile || (targetFileId && files.length === 1)) {
        return { success: true, is_folder: false, title: files[0].name, token, files };
    }
    return { success: true, is_folder: true, title: rootTitle || `Gofile ${rootId}`, token, files };
}

// --- Bunkr Album ---
async function resolveBunkr(url: string): Promise<FolderResult> {
    const m = /https?:\/\/(?:[\w.]+\.)?(bunkr\.[a-z]{2,6}|bunkrr\.[a-z]{2,6})\/a\/([a-zA-Z0-9_-]+)/.exec(url);
    if (!m) return { success: false, error: 'Not a Bunkr album' };
    let domain = m[1].toLowerCase();
    if (DEAD_BUNKR_DOMAINS.has(domain)) domain = MAIN_BUNKR_DOMAIN;
    const albumId = m[2];

    let targetUrl = `https://${domain}/a/${albumId}?advanced=1`;
    let html: string;
    let finalHost = domain;
    try {
        const resp = await fetchWithTimeout(targetUrl, { timeoutMs: 12000 });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        html = await resp.text();
        finalHost = new URL(resp.url || targetUrl).host || domain;
    } catch {
        targetUrl = `https://${domain}/a/${albumId}`;
        const resp = await fetchWithTimeout(targetUrl, { timeoutMs: 12000 });
        if (!resp.ok) return { success: false, error: `Failed to fetch Bunkr album: HTTP ${resp.status}` };
        html = await resp.text();
        finalHost = new URL(resp.url || targetUrl).host || domain;
    }

    const titleM = /<title>([\s\S]*?)<\/title>/i.exec(html);
    const title = titleM ? unescapeHtml(titleM[1].split('|')[0]).trim() : `Bunkr Album ${albumId}`;

    const files: FolderFileItem[] = [];
    const jsonM = /window\.albumFiles\s*=\s*(\[[\s\S]*?\])\s*;/.exec(html);
    if (jsonM) {
        const rawJson = jsonM[1];
        let items: Array<{ slug?: string; original?: string; name?: string; size?: number }> | null = null;
        try {
            const cleaned = rawJson
                .replace(/([{\s,])(\w+):/g, '$1"$2":')
                .replaceAll("\\'", "'")
                .replace(/,\s*([\]}])/g, '$1')
                .replace(/\\([^"\\/bfnrtu])/g, '$1');
            items = JSON.parse(cleaned) as typeof items;
        } catch {
            items = null;
        }

        if (!items) {
            items = [];
            for (const itemM of rawJson.matchAll(/\{[^{}]*?["']?slug["']?\s*:\s*["']([^"']+)["'][^{}]*?\}/gs)) {
                const objStr = itemM[0];
                const slug = itemM[1];
                const origM = /["']?original["']?\s*:\s*["']((?:\\.|[^"\\])*)["']/.exec(objStr);
                const nameM = /["']?name["']?\s*:\s*["']((?:\\.|[^"\\])*)["']/.exec(objStr);
                const rawName = (origM?.[1] || nameM?.[1] || slug).replaceAll("\\'", "'").replaceAll('\\"', '"');
                const sizeM = /["']?size["']?\s*:\s*(\d+)/.exec(objStr);
                items.push({ slug, original: rawName, size: sizeM ? Number.parseInt(sizeM[1], 10) : 0 });
            }
        }

        for (const item of items ?? []) {
            if (!item.slug) continue;
            const name = unescapeHtml(String(item.original || item.name || item.slug)).trim();
            files.push({
                name,
                url: `https://${finalHost}/f/${item.slug}`,
                size: item.size ?? 0,
            });
        }
    }

    if (files.length === 0) {
        let currHtml = html;
        if (targetUrl.includes('?advanced=1') || currHtml.includes('window.albumFiles')) {
            try {
                const p1 = await fetchWithTimeout(`https://${finalHost}/a/${albumId}`, { timeoutMs: 12000 });
                if (p1.ok) currHtml = await p1.text();
            } catch {
                // keep existing html
            }
        }

        const seen = new Set<string>();
        let page = 1;
        while (true) {
            let newItems = 0;
            for (const lm of currHtml.matchAll(/href=['"]([^'"]+\/[fvd]\/[a-zA-Z0-9_-]+)['"]/g)) {
                const link = lm[1];
                if (link.includes('file.slug')) continue;
                const slug = link.replace(/\/+$/, '').split('/').pop();
                if (slug && !seen.has(slug)) {
                    seen.add(slug);
                    newItems++;
                    files.push({ name: slug, url: `https://${finalHost}/f/${slug}` });
                }
            }
            const nextPage = page + 1;
            if (newItems === 0 || !currHtml.includes(`page=${nextPage}`) || page >= MAX_FOLDER_PAGES) break;
            page = nextPage;
            try {
                const pr = await fetchWithTimeout(`https://${finalHost}/a/${albumId}?page=${page}`, {
                    timeoutMs: 12000,
                });
                if (!pr.ok) break;
                currHtml = await pr.text();
            } catch {
                break;
            }
        }
    }

    if (files.length === 0) return { success: false, error: `No downloadable files found in Bunkr album ${albumId}` };
    return { success: true, is_folder: true, title, files };
}

// --- Filester Folder ---
function hasPasswordForm(html: string): boolean {
    return html.includes('password-form') || html.includes('Password Required') || PASSWORD_FORM_RE.test(html);
}

async function resolveFilester(url: string): Promise<FolderResult> {
    const m = /https?:\/\/(?:[\w.]+\.)?(filester\.[a-z]{2,6})\/f\/([a-fA-F0-9]{16})/.exec(url);
    if (!m) return { success: false, error: 'Not a Filester folder' };
    const domain = m[1].toLowerCase();
    const rootFolderId = m[2];

    const jar = new CookieJar();
    const passwords = getCandidatePasswords(url);
    let activePassword: string | null = null;

    const queue = [rootFolderId];
    const visitedFolders = new Set<string>();
    const seenFiles = new Set<string>();
    const files: FolderFileItem[] = [];
    let rootTitle: string | null = null;

    while (queue.length > 0 && visitedFolders.size < 20) {
        const folderId = queue.shift();
        if (folderId === undefined) break;
        if (visitedFolders.has(folderId)) continue;
        visitedFolders.add(folderId);

        for (let page = 1; page <= MAX_FOLDER_PAGES; page++) {
            const pageUrl = `https://${domain}/f/${folderId}${page > 1 ? `?page=${page}` : ''}`;
            let html: string;
            try {
                const resp = await fetchWithTimeout(pageUrl, { jar, timeoutMs: 12000 });
                if (!resp.ok) break;
                html = await resp.text();
            } catch {
                break;
            }

            if (hasPasswordForm(html)) {
                const nonceM = /name=["']nonce["']\s+value=["']([^"']+)["']/.exec(html);
                const actionM = /action=["']([^"']+)["']/.exec(html);
                if (nonceM && actionM && passwords.length > 0) {
                    const nonce = nonceM[1];
                    const actionUrl = new URL(actionM[1], pageUrl).toString();
                    for (const pw of passwords) {
                        const encodedPw = Buffer.from(`${pw}|${Date.now()}|${nonce}`, 'utf8').toString('base64');
                        try {
                            const pwResp = await fetchWithTimeout(actionUrl, {
                                method: 'POST',
                                body: new URLSearchParams({ nonce, password: encodedPw }).toString(),
                                jar,
                                headers: {
                                    'Content-Type': 'application/x-www-form-urlencoded',
                                    Referer: pageUrl,
                                },
                                timeoutMs: 10000,
                            });
                            const pwHtml = await pwResp.text();
                            if (!hasPasswordForm(pwHtml)) {
                                html = pwHtml;
                                activePassword = pw;
                                break;
                            }
                        } catch {
                            // try next password
                        }
                    }
                }
                if (hasPasswordForm(html)) {
                    return {
                        success: false,
                        password_required: true,
                        error: 'Password required for this folder. Append #password=yourpassword or add to mpv/passwords.txt',
                    };
                }
            }

            if (!rootTitle) {
                const titleM =
                    /class="folder-title"[^>]*>\s*([^<]+)\s*<\/h1>/.exec(html) ||
                    />\s*([^<]*)\s*<\/h\d+>\s*<div[^>]*>\s*<span[^>]*>\s*Created/.exec(html) ||
                    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
                    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(html) ||
                    /<title>([\s\S]*?)<\/title>/i.exec(html);
                if (titleM) rootTitle = unescapeHtml(titleM[1].split('|')[0]).trim();
            }

            const matches = Array.from(html.matchAll(/downloadFile\(['"]([a-zA-Z0-9]+)['"]\)/g), (x) => x[1]);
            const names = Array.from(html.matchAll(/data-name=['"]([^'"]+)['"]/g), (x) => x[1]);
            const sizes = Array.from(html.matchAll(/data-size=['"](\d+)['"]/g), (x) => x[1]);
            const subfolders = Array.from(html.matchAll(/\/f\/([a-f0-9]{16})/g), (x) => x[1]);

            let newItems = 0;
            for (let i = 0; i < matches.length; i++) {
                const fid = matches[i];
                if (seenFiles.has(fid)) continue;
                seenFiles.add(fid);
                newItems++;
                const fname = i < names.length ? unescapeHtml(names[i]).trim() : fid;
                const fsize = i < sizes.length ? Number.parseInt(sizes[i], 10) : 0;
                let fileUrl = `https://${domain}/d/${fid}`;
                if (activePassword) fileUrl += `#password=${activePassword}`;
                files.push({ name: fname, url: fileUrl, size: fsize });
            }

            for (const sfId of subfolders) {
                if (!visitedFolders.has(sfId) && !queue.includes(sfId)) {
                    queue.push(sfId);
                    newItems++;
                }
            }

            if (newItems === 0 || !html.includes(`page=${page + 1}`)) break;
        }
    }

    return { success: true, is_folder: true, title: rootTitle || `Filester Folder ${rootFolderId}`, files };
}

// --- Mega Folder (built-in node:crypto AES-128-ECB / AES-128-CBC) ---
function b64Dec(data: string): Buffer {
    const norm = data.replaceAll('-', '+').replaceAll('_', '/');
    const pad = '='.repeat((4 - (norm.length % 4)) % 4);
    return Buffer.from(norm + pad, 'base64');
}

function aesEcbDecrypt(key: Buffer, data: Buffer): Buffer {
    const decipher = createDecipheriv('aes-128-ecb', key, null);
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(data), decipher.final()]);
}

function aesCbcDecryptZeroIv(key: Buffer, data: Buffer): Buffer {
    const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0));
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(data), decipher.final()]);
}

function parseMegaAttrName(decA: Buffer): string | null {
    const marker = Buffer.from('MEGA{');
    const idx = decA.indexOf(marker);
    if (idx === -1) return null;
    const raw = decA.subarray(idx + 4);
    const closing = raw.lastIndexOf(0x7d); // '}'
    if (closing === -1) return null;
    const meta = JSON.parse(raw.subarray(0, closing + 1).toString('utf8')) as { n?: string };
    return meta.n || null;
}

interface MegaNode {
    h?: string;
    p?: string;
    t?: number;
    k?: string;
    a?: string;
    s?: number;
}

async function resolveMega(url: string): Promise<FolderResult> {
    const m =
        /mega\.(?:nz|co\.nz)\/(?:folder\/([a-zA-Z0-9_-]+)#([a-zA-Z0-9_-]+)(?:\/folder\/([a-zA-Z0-9_-]+))?|#F!([a-zA-Z0-9_-]+)!([a-zA-Z0-9_-]+))/.exec(
            url,
        );
    if (!m) return { success: false, error: 'Not a Mega folder URL' };

    const folderId = m[1] || m[4];
    const folderKey = m[2] || m[5];
    const targetSubfolderId = m[3] || null;

    let masterKey: Buffer;
    try {
        masterKey = b64Dec(folderKey);
    } catch (err) {
        return {
            success: false,
            error: `Failed to decode master key: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    let data: unknown;
    try {
        const resp = await fetchWithTimeout(
            `https://g.api.mega.co.nz/cs?id=${Math.floor(Date.now() / 1000)}&n=${folderId}`,
            {
                method: 'POST',
                body: JSON.stringify([{ a: 'f', c: '1', r: '1', ca: 1 }]),
                headers: { 'Content-Type': 'application/json', 'User-Agent': DEFAULT_USER_AGENT },
                timeoutMs: 15000,
            },
        );
        data = await resp.json();
    } catch (err) {
        return {
            success: false,
            error: `Failed to query Mega API: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    if (
        !Array.isArray(data) ||
        data.length === 0 ||
        typeof data[0] !== 'object' ||
        data[0] === null ||
        !('f' in data[0])
    ) {
        const errCode = Array.isArray(data) && typeof data[0] === 'number' ? data[0] : 'Invalid response';
        return { success: false, error: `Mega API error: ${errCode}` };
    }

    const nodes = ((data[0] as { f?: MegaNode[] }).f ?? []) as MegaNode[];
    let folderTitle = `Mega Folder ${folderId}`;

    let allowedParents: Set<string> | null = null;
    if (targetSubfolderId) {
        allowedParents = new Set([targetSubfolderId]);
        let added = true;
        while (added) {
            added = false;
            for (const n of nodes) {
                if (n.t === 1 && n.p && allowedParents.has(n.p) && n.h && !allowedParents.has(n.h)) {
                    allowedParents.add(n.h);
                    added = true;
                }
            }
        }
    }

    const targetRootH = targetSubfolderId || folderId;
    const rootNode = nodes.find((n) => n.h === targetRootH);
    if (rootNode?.a) {
        try {
            let decKey = masterKey;
            if (rootNode.k?.includes(':')) {
                decKey = aesEcbDecrypt(masterKey, b64Dec(rootNode.k.split(':')[1]));
            }
            const name = parseMegaAttrName(aesCbcDecryptZeroIv(decKey, b64Dec(rootNode.a)));
            if (name) folderTitle = name;
        } catch {
            // ignore
        }
    }

    if (folderTitle === `Mega Folder ${folderId}`) {
        for (const n of nodes) {
            if (n.t === 1 && n.k?.includes(':') && n.a) {
                try {
                    const decK = aesEcbDecrypt(masterKey, b64Dec(n.k.split(':')[1]));
                    const name = parseMegaAttrName(aesCbcDecryptZeroIv(decK, b64Dec(n.a)));
                    if (name) {
                        folderTitle = name;
                        break;
                    }
                } catch {
                    // ignore
                }
            }
        }
    }

    const allFiles: FolderFileItem[] = [];
    for (const n of nodes) {
        if (n.t !== 0) continue;
        if (allowedParents && (!n.p || !allowedParents.has(n.p))) continue;
        if (!n.k?.includes(':') || !n.a || !n.h) continue;
        try {
            const decK = aesEcbDecrypt(masterKey, b64Dec(n.k.split(':')[1]));
            if (decK.length < 32) continue;
            const fileKey = Buffer.alloc(16);
            for (let i = 0; i < 4; i++) {
                const a = decK.readUInt32BE(i * 4);
                const b = decK.readUInt32BE((i + 4) * 4);
                fileKey.writeUInt32BE((a ^ b) >>> 0, i * 4);
            }
            const fname = parseMegaAttrName(aesCbcDecryptZeroIv(fileKey, b64Dec(n.a)));
            if (fname !== null) {
                allFiles.push({
                    name: fname,
                    url: `https://mega.nz/folder/${folderId}#${folderKey}/file/${n.h}`,
                    size: n.s ?? 0,
                });
            }
        } catch {
            // ignore undecryptable node
        }
    }

    const mediaFiles = allFiles.filter((f) => MEDIA_EXTS.has(extname(f.name.toLowerCase())));
    const selected = mediaFiles.length > 0 ? mediaFiles : allFiles;
    selected.sort((a, b) => naturalCompare(a.name, b.name));

    return { success: true, is_folder: true, title: folderTitle, files: selected };
}

// --- Cyberfile Folder ---
async function resolveCyberfile(url: string): Promise<FolderResult> {
    const m = /^https?:\/\/(?:www\.)?(cyberfile\.(?:me|su))\/(?:folder|shared)\/([a-zA-Z0-9_-]+)/i.exec(url);
    if (!m) return { success: false, error: 'Not a valid Cyberfile folder or shared URL' };

    const domain = m[1].toLowerCase();
    const folderToken = m[2];
    const passM = /[#&]password=([^&#]+)/.exec(url);
    let folderPassword = passM ? decodeURIComponent(passM[1]) : null;
    if (!folderPassword) {
        const cPws = getCandidatePasswords(url);
        if (cPws.length > 0) folderPassword = cPws[0];
    }
    const cleanUrl = url.split('#')[0];

    const jar = new CookieJar();
    let initialHtml: string;
    let finalUrl: string;
    try {
        const resp = await fetchWithTimeout(cleanUrl, { jar, timeoutMs: 15000 });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        initialHtml = await resp.text();
        finalUrl = resp.url || cleanUrl;
    } catch (err) {
        return {
            success: false,
            error: `Failed to fetch Cyberfile page: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    if (initialHtml.includes('name="folderPassword"') && folderPassword) {
        try {
            const pwResp = await fetchWithTimeout(finalUrl, {
                method: 'POST',
                body: new URLSearchParams({ submit_me: '1', folderPassword }).toString(),
                jar,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: finalUrl },
                timeoutMs: 15000,
            });
            initialHtml = await pwResp.text();
            finalUrl = pwResp.url || finalUrl;
        } catch {
            // ignore
        }
    }

    const folderIdM = /loadImages\('folder',\s*'(\d+)'/.exec(initialHtml);
    const initialPageType = folderIdM ? 'folder' : 'nonaccountshared';
    const initialNodeId = folderIdM ? folderIdM[1] : '';

    const queue: Array<[string, string, string]> = [[initialPageType, initialNodeId, '']];
    const visitedNodes = new Set<string>();
    const seenUrls = new Set<string>();
    const allFiles: FolderFileItem[] = [];
    let folderTitle: string | null = null;

    while (queue.length > 0 && visitedNodes.size < 30) {
        const page = queue.shift();
        if (page === undefined) break;
        const [pageType, nodeId, folderLabel] = page;
        if (nodeId && visitedNodes.has(nodeId)) continue;
        visitedNodes.add(nodeId || '__root__');

        for (let page = 1; page <= MAX_FOLDER_PAGES; page++) {
            let data: { page_title?: string; html?: string };
            try {
                const resp2 = await fetchWithTimeout(`https://${domain}/account/ajax/load_files`, {
                    method: 'POST',
                    body: new URLSearchParams({
                        pageType,
                        nodeId,
                        perPage: '100',
                        filterOrderBy: '',
                        'additionalParams[searchTerm]': '',
                        'additionalParams[filterUploadedDateRange]': '',
                        pageStart: String(page),
                    }).toString(),
                    jar,
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'X-Requested-With': 'XMLHttpRequest',
                        Referer: finalUrl,
                    },
                    timeoutMs: 15000,
                });
                data = (await resp2.json()) as typeof data;
            } catch {
                break;
            }

            if (!data || typeof data !== 'object') break;
            const rawTitle = (data.page_title || '').trim();
            if (folderLabel && (!folderTitle || folderTitle.includes('Shared Files'))) {
                folderTitle = folderLabel;
            } else if (rawTitle && !folderTitle) {
                folderTitle = unescapeHtml(rawTitle);
            }

            const innerHtml = data.html || '';
            if (!innerHtml) break;

            let newOnPage = 0;
            for (const sm of innerHtml.matchAll(/<div[^>]*(dttitle[\s\S]*?)(?:<\/span><\/div>|<\/div><\/div>)/g)) {
                const s = sm[1];
                const furlM = /dtfullurl\s*=\s*"(https?[^"]+)"/.exec(s);
                const fnameM = /dtfilename\s*=\s*"([^"]+)"/.exec(s);
                const fsizeM = /dtsizeraw\s*=\s*"(\d+)"/.exec(s);
                const fidM = /fileId\s*=\s*"(\d+)"/.exec(s);
                if (!furlM || !fidM) continue;
                const furl = furlM[1].trim();
                const fid = fidM[1].trim();
                if (seenUrls.has(furl)) continue;
                seenUrls.add(furl);
                newOnPage++;
                const fname = fnameM ? unescapeHtml(fnameM[1]).trim() : fid;
                const fsize = fsizeM ? Number.parseInt(fsizeM[1], 10) : 0;
                let canonicalUrl = `${furl}#fileId=${fid}`;
                if (folderPassword) canonicalUrl += `&password=${encodeURIComponent(folderPassword)}`;
                allFiles.push({ name: fname, url: canonicalUrl, size: fsize });
            }

            let subfoldersOnPage = 0;
            for (const subM of innerHtml.matchAll(
                /folderId="(\d+)"[^>]*>[\s\S]*?<span class="filename">([^<]+)<\/span>/g,
            )) {
                subfoldersOnPage++;
                const subId = subM[1];
                const subName = unescapeHtml(subM[2]).trim();
                if (!visitedNodes.has(subId)) queue.push([pageType, subId, subName]);
            }

            const totalPagesM = /id=["']rspTotalPages["']\s+value=["'](\d+)["']/.exec(innerHtml);
            const maxPages = totalPagesM ? Math.max(1, Number.parseInt(totalPagesM[1], 10)) : MAX_FOLDER_PAGES;
            if (page >= maxPages || (newOnPage === 0 && subfoldersOnPage === 0)) break;
        }
    }

    if (!folderTitle) folderTitle = `Cyberfile ${folderToken}`;
    const mediaFiles = allFiles.filter((f) => MEDIA_EXTS.has(extname(f.name.toLowerCase())));
    const selected = mediaFiles.length > 0 ? mediaFiles : allFiles;
    selected.sort((a, b) => naturalCompare(a.name, b.name));

    if (selected.length === 0) return { success: false, error: 'No files found in Cyberfile folder' };
    return { success: true, is_folder: true, title: folderTitle, files: selected };
}

// --- Turbo.cr Album ---
async function resolveTurbocr(url: string): Promise<FolderResult> {
    const m = new RegExp(`https?://(?:www\\.)?${TURBOCR_DOMAINS_RE}/a/([a-zA-Z0-9\\-_]+)`, 'i').exec(url);
    if (!m) return { success: false, error: 'Not a valid turbo.cr album URL' };
    const domain = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    const albumId = m[1];

    let html: string;
    try {
        const resp = await fetchWithTimeout(`https://${domain}/a/${albumId}`, {
            headers: { Referer: `https://${domain}/` },
            timeoutMs: 12000,
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        html = await resp.text();
    } catch (err) {
        return {
            success: false,
            error: `Failed to fetch turbo.cr album: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    const titleM = /<title>([^<]+?)(?:\s*[-—|]\s*turbo\.cr|\s*-\s*Saint Video Hosting)?<\/title>/i.exec(html);
    const title = titleM ? unescapeHtml(titleM[1]).trim() : `turbo.cr Album ${albumId}`;

    const files: FolderFileItem[] = [];
    const jsonM = /const\s+FILES\s*=\s*(\[[\s\S]*?\])(?:\s*;|\s*<\/script>|\s*[\r\n])/.exec(html);
    if (jsonM) {
        try {
            const rawJson = jsonM[1].replace(/,\s*\]/g, ']').replace(/([{\s,])(\w+):/g, '$1"$2":');
            const items = JSON.parse(rawJson) as Array<{ id?: string; name?: string; size?: number }>;
            for (const item of items) {
                if (!item.id) continue;
                files.push({
                    name: unescapeHtml(item.name || `${item.id}.mp4`).trim(),
                    url: `https://${domain}/v/${item.id}`,
                    size: item.size ?? 0,
                });
            }
        } catch {
            // fall through to HTML grid
        }
    }

    if (files.length === 0) {
        const seen = new Set<string>();
        for (const card of html.matchAll(/<[^>]+data-id=["']([a-zA-Z0-9\-_]+)["'][^>]*>/g)) {
            const tag = card[0];
            const fid = card[1];
            if (seen.has(fid)) continue;
            const nameM = /data-name=["']([^"']+)["']/.exec(tag);
            const sizeM = /data-size=["'](\d+)["']/.exec(tag);
            if (!nameM && !sizeM) continue;
            seen.add(fid);
            files.push({
                name: nameM ? unescapeHtml(nameM[1]).trim() : `${fid}.mp4`,
                url: `https://${domain}/v/${fid}`,
                size: sizeM ? Number.parseInt(sizeM[1], 10) : 0,
            });
        }
    }

    if (files.length === 0) return { success: false, error: 'No files found in turbo.cr album' };
    return { success: true, is_folder: true, title, files };
}

// --- AllDebrid Magnet ---
function parseAllDebridKey(text: string): string {
    if (!text) return '';
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));
    for (const line of lines) {
        const m = /^(?:ACCOUNT_?|KEY_?)?(?:A|1)\s*=\s*([A-Za-z0-9]{20})/i.exec(line);
        if (m) return m[1];
    }
    for (const line of lines) {
        const m = /^([A-Za-z0-9]{20})$/.exec(line);
        if (m) return m[1];
    }
    const m = /[A-Za-z0-9]{20}/.exec(text);
    return m ? m[0] : '';
}

async function resolveAlldebrid(url: string): Promise<FolderResult> {
    const m = /alldebrid\.(?:com|fr|org|it|de|es)\/getMagnet\/(\d+)/i.exec(url);
    if (!m) return { success: false, error: 'Invalid AllDebrid magnet URL' };
    const magnetId = m[1];

    let apiKey = '';
    for (const p of [
        ...(process.env.ALLDEBRID_KEY_FILE ? [process.env.ALLDEBRID_KEY_FILE] : []),
        join(process.env.APPDATA || '', 'mpv', 'alldebrid_key.txt'),
        join(dirname(import.meta.path), '..', '..', 'alldebrid_key.txt'),
    ]) {
        if (existsSync(p)) {
            try {
                apiKey = parseAllDebridKey(readFileSync(p, 'utf8'));
                if (apiKey) break;
            } catch {
                // ignore
            }
        }
    }
    if (!apiKey) apiKey = parseAllDebridKey((process.env.ALLDEBRID_API_KEY || '').trim());
    if (!apiKey) {
        return {
            success: false,
            error: 'No AllDebrid API key found (set ALLDEBRID_API_KEY, ALLDEBRID_KEY_FILE, or place alldebrid_key.txt in mpv dir)',
        };
    }

    let data: {
        status?: string;
        error?: { message?: string };
        data?: {
            magnets?: {
                filename?: string;
                statusCode?: number;
                status?: string;
                files?: unknown;
            };
        };
    };
    try {
        const resp = await fetchWithTimeout(`https://api.alldebrid.com/v4.1/magnet/status?agent=mpv&id=${magnetId}`, {
            headers: { Authorization: `Bearer ${apiKey}`, 'User-Agent': 'mpv-folder-resolver/1.0' },
            timeoutMs: 15000,
        });
        data = (await resp.json()) as typeof data;
    } catch (err) {
        return {
            success: false,
            error: `Failed to fetch AllDebrid magnet status: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    if (data.status !== 'success') {
        return { success: false, error: `AllDebrid error: ${data.error?.message || 'Unknown error'}` };
    }

    const magnet = data.data?.magnets ?? {};
    const torrentName = magnet.filename || `Magnet ${magnetId}`;
    if (magnet.statusCode !== undefined && magnet.statusCode !== 4) {
        return {
            success: false,
            error: `AllDebrid torrent is not ready yet (Status: ${magnet.status || 'Unknown'}, Code: ${magnet.statusCode}). Please wait for download to finish on AllDebrid.`,
        };
    }

    const webdavDrives = (process.env.ALLDEBRID_WEBDAV_DRIVES || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((d) => join(d, 'magnets'))
        .filter((d) => isDir(d));
    let refreshedRc = false;

    async function refreshRcloneMagnet(name: string): Promise<void> {
        for (const port of [5572, 5573]) {
            try {
                await fetch(`http://127.0.0.1:${port}/vfs/refresh`, {
                    method: 'POST',
                    body: JSON.stringify({ dir: `magnets/${name}` }),
                    headers: { 'Content-Type': 'application/json' },
                    signal: AbortSignal.timeout(3000),
                });
            } catch {
                // ignore
            }
        }
    }

    const files: FolderFileItem[] = [];
    async function crawl(items: unknown, relDir = ''): Promise<void> {
        if (Array.isArray(items)) {
            for (const it of items) await crawl(it, relDir);
        } else if (items && typeof items === 'object') {
            const obj = items as { l?: string; n?: string; s?: number; e?: unknown };
            const name = obj.n || 'Unknown';
            if (obj.l) {
                const ext = extname(name).toLowerCase();
                if (MEDIA_EXTS.has(ext)) {
                    let playUrl = obj.l;
                    const relFile = relDir ? join(relDir, name) : name;
                    for (const wd of webdavDrives) {
                        const candidate = join(wd, torrentName, relFile);
                        if (!existsSync(candidate) && !refreshedRc) {
                            await refreshRcloneMagnet(torrentName);
                            refreshedRc = true;
                        }
                        if (existsSync(candidate)) {
                            playUrl = candidate;
                            break;
                        }
                        const candidateDirect = join(wd, relFile);
                        if (existsSync(candidateDirect)) {
                            playUrl = candidateDirect;
                            break;
                        }
                    }
                    files.push({ name, url: playUrl, size: obj.s ?? 0 });
                }
            }
            if (obj.e) {
                const subDir = relDir || name !== torrentName ? join(relDir, name) : relDir;
                await crawl(obj.e, subDir);
            }
        }
    }

    await crawl(magnet.files ?? []);
    if (files.length === 0) return { success: false, error: 'No playable media files found in AllDebrid magnet' };
    files.sort((a, b) => naturalCompare(a.name, b.name));
    return { success: true, is_folder: true, title: torrentName, files };
}

// --- FileDitch Album ---
async function resolveFileditchAlbum(url: string): Promise<FolderResult> {
    const m = /https?:\/\/(?:www\.)?fileditchalbums\.st\/([a-z0-9]{10})(?:[/?#]|$)/i.exec(url);
    if (!m) return { success: false, error: 'Not a valid FileDitch album URL' };
    const albumId = m[1];
    const albumUrl = `https://fileditchalbums.st/${albumId}`;
    let title: string | null = null;
    const files: FolderFileItem[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= MAX_FOLDER_PAGES; page++) {
        const pageUrl = page === 1 ? albumUrl : `${albumUrl}?p=${page}`;
        let html: string;
        try {
            const resp = await fetchWithTimeout(pageUrl, { timeoutMs: 15000 });
            if (resp.status === 404 && page === 1) {
                return { success: false, error: 'FileDitch album not found (HTTP 404)' };
            }
            if (!resp.ok) {
                return { success: false, error: `Failed to fetch FileDitch album page ${page}: HTTP ${resp.status}` };
            }
            html = await resp.text();
        } catch (err) {
            return {
                success: false,
                error: `Failed to fetch FileDitch album page ${page}: ${err instanceof Error ? err.message : String(err)}`,
            };
        }

        if (title === null) {
            const titleM = /<h1 class="title"[^>]*>\s*([^<]+)/.exec(html);
            title = titleM ? unescapeHtml(titleM[1]).trim() : `FileDitch Album ${albumId}`;
        }

        let newItems = 0;
        for (const cardM of html.matchAll(/<article class="card"[^>]*>([\s\S]*?)<\/article>/g)) {
            const linkM = /<a class="name"[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/.exec(cardM[1]);
            if (!linkM) continue;
            const itemUrl = unescapeHtml(linkM[1]);
            if (seen.has(itemUrl) || !itemUrl.startsWith('https://')) continue;
            seen.add(itemUrl);
            newItems++;
            let name = unescapeHtml(linkM[2]).trim();
            if (!name) {
                const raw = itemUrl.split('/').pop() || 'file';
                try {
                    name = decodeURIComponent(raw);
                } catch {
                    name = raw;
                }
            }
            files.push({ name, url: itemUrl });
        }

        if (newItems === 0 || !new RegExp(`href="[^"]*[?&]p=${page + 1}"`).test(html)) break;
    }

    if (files.length === 0) return { success: false, error: 'No files found in FileDitch album' };
    return { success: true, is_folder: true, title: title || `FileDitch Album ${albumId}`, files };
}

function prunePlaylists(baseDir: string): void {
    try {
        const now = Date.now();
        const found = readdirSync(baseDir, { withFileTypes: true })
            .filter((e) => e.isFile() && e.name.startsWith('temp_folder_') && e.name.endsWith('.m3u8'))
            .map((e) => {
                const p = join(baseDir, e.name);
                return { path: p, mtime: statSync(p).mtimeMs };
            })
            .sort((a, b) => b.mtime - a.mtime);

        for (let i = 0; i < found.length; i++) {
            if (i >= PLAYLIST_KEEP || now - found[i].mtime > PLAYLIST_MAX_AGE_MS) {
                try {
                    unlinkSync(found[i].path);
                } catch {
                    // ignore
                }
            }
        }
    } catch {
        // ignore
    }
}

function m3u8Text(value: unknown): string {
    return String(value ?? '')
        .replace(/[\r\n]/g, ' ')
        .trim();
}

function writeM3u8(playlistInfo: FolderResult, outputPath?: string): string {
    let outPath = outputPath;
    if (!outPath) {
        const mpvDir = process.env.APPDATA ? join(process.env.APPDATA, 'mpv') : tmpdir();
        const baseDir = isDir(mpvDir) ? mpvDir : tmpdir();
        prunePlaylists(baseDir);
        outPath = join(baseDir, `temp_folder_${Math.floor(Date.now() / 1000)}_${process.pid}.m3u8`);
    }

    const lines = ['#EXTM3U', `#PLAYLIST:${m3u8Text(playlistInfo.title || 'Folder Playlist')}`];
    for (const item of playlistInfo.files ?? []) {
        const name = m3u8Text(item.name || 'Unknown') || 'Unknown';
        const url = m3u8Text(item.url || '');
        if (!url) continue;
        lines.push(`#EXTINF:-1,${name}`, url);
    }
    writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
    return outPath;
}

export async function resolve(rawUrl: string, outPlaylist?: string): Promise<FolderResult> {
    const url = rawUrl.trim();
    const dispatch = async (): Promise<FolderResult> => {
        if (new RegExp(PIXELDRAIN_DOMAINS_RE, 'i').test(url)) return resolvePixeldrain(url);
        if (url.includes('gofile.io')) return resolveGofile(url);
        if (url.includes('bunkr.') || url.includes('bunkrr.')) return resolveBunkr(url);
        if (url.includes('filester.')) return resolveFilester(url);
        if (url.includes('mega.nz') || url.includes('mega.co.nz')) return resolveMega(url);
        if (url.includes('cyberfile.me') || url.includes('cyberfile.su')) return resolveCyberfile(url);
        if (new RegExp(TURBOCR_DOMAINS_RE, 'i').test(url) && url.includes('/a/')) return resolveTurbocr(url);
        if (url.toLowerCase().includes('fileditchalbums.st')) return resolveFileditchAlbum(url);
        if (url.toLowerCase().includes('/getmagnet/')) return resolveAlldebrid(url);
        return { success: false, error: `Unsupported folder hoster: ${url}` };
    };

    let result = await runWithDeadline(dispatch, 180, 'Folder resolver');

    if (result.success && result.files && result.files.length > 0) {
        const filtered = result.files.filter((f) => {
            if (isArchiveName(f.name)) return false;
            try {
                if (isArchiveName(new URL(f.url).pathname)) return false;
            } catch {
                // local path or non-URL
            }
            return true;
        });
        if (filtered.length === 0) {
            result = { success: false, error: 'No playable files found (only compressed archives)' };
        } else {
            result.files = filtered;
        }
    }

    if (result.success && result.is_folder && result.files && result.files.length > 0) {
        result.playlist_file = writeM3u8(result, outPlaylist);
        result.count = result.files.length;
    }

    return result;
}

export async function cli(target: string, outPlaylist?: string): Promise<FolderResult> {
    return resolve(target, outPlaylist);
}

if (import.meta.main) {
    if (process.argv.length < 3) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
        process.exit(1);
    }
    console.log(JSON.stringify(await cli(process.argv[2], process.argv[3])));
}
