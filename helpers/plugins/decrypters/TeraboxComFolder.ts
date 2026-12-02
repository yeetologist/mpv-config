/**
 * TeraboxComFolder decrypter (11 domains: terabox.*, 1024tera.*, etc.).
 * Port of JDownloader's decrypter/TeraboxComFolder.java:
 * 1. Parse `surl` / `dir` (or legacy `path`) / numeric `fsid` from the share URL (JD:502-519)
 * 2. Paginate `/share/list?app_id=250528&web=1&channel=dubox&clienttype=0&...&num=20` (JD:251-292)
 * 3. Emit the `dlink` of each file entry (JD hands entries to the Terabox hoster)
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { extractTeraboxShortUrl } from '../hosters/TeraboxCom.ts';

export interface TeraboxShareParams {
    surl: string;
    dir: string | null;
    fsid: string | null;
}

/** JD-SYNC: decrypter/TeraboxComFolder.java:502-519 - surl, dir/path and numeric fsid. */
export function parseTeraboxShareUrl(rawUrl: string): TeraboxShareParams | null {
    const surl = extractTeraboxShortUrl(rawUrl);
    if (!surl) return null;
    let query: URLSearchParams;
    try {
        query = new URL(rawUrl).searchParams;
    } catch {
        return null;
    }
    const dir = query.get('dir') ?? query.get('path');
    const rawFsid = query.get('fsid');
    const fsid = rawFsid && /^\d+$/.test(rawFsid) ? rawFsid : null;
    return { surl, dir: dir || null, fsid };
}

/** JD-SYNC: decrypter/TeraboxComFolder.java:251-278 - share list request with paging and optional dir. */
export function buildTeraboxListUrl(origin: string, params: TeraboxShareParams, page: number): string {
    const q = new URLSearchParams({
        app_id: '250528',
        web: '1',
        channel: 'dubox',
        clienttype: '0',
        jsToken: '',
        'dp-logid': '',
        site_referer: '',
        by: 'name',
        order: 'asc',
        desc: '1',
        shorturl: params.surl,
    });
    if (params.dir) {
        q.set('dir', params.dir);
        if (params.fsid) q.set('fid', params.fsid);
    } else {
        q.set('root', '1');
    }
    q.set('page', String(page));
    q.set('num', '20');
    return `${origin}/share/list?${q.toString()}`;
}

export interface TeraboxListEntry {
    isdir?: number;
    dlink?: string;
    server_filename?: string;
    fs_id?: number;
}

export interface TeraboxListPage {
    errno: number;
    list: TeraboxListEntry[];
}

/** JD-SYNC: decrypter/TeraboxComFolder.java:280-292,354-361 - errno plus item list. */
export function parseTeraboxListPage(payload: unknown): TeraboxListPage {
    const record = (payload && typeof payload === 'object' ? payload : {}) as {
        errno?: unknown;
        list?: unknown;
    };
    const errno = typeof record.errno === 'number' ? record.errno : Number.parseInt(String(record.errno ?? ''), 10);
    const list = Array.isArray(record.list) ? (record.list as TeraboxListEntry[]) : [];
    return { errno: Number.isFinite(errno) ? errno : -1, list };
}

const MAX_ITEMS_PER_PAGE = 20;

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const params = parseTeraboxShareUrl(ctx.url);
    if (!params) {
        return { success: false, error: 'TeraboxComFolder: unsupported share URL' };
    }

    const origin = new URL(ctx.url).origin;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json', Referer: ctx.url };
    const items: CrawlItem[] = [];
    let passwordRequired = false;

    for (let page = 1; page <= 50; page++) {
        const listUrl = buildTeraboxListUrl(origin, params, page);
        const resp = await fetchWithTimeout(listUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) {
            return { success: false, error: `TeraboxComFolder: API HTTP ${resp.status}` };
        }
        const pageData = parseTeraboxListPage(await resp.json());
        if (pageData.errno === -9) {
            // JD:282-353 - password-protected folder; needs interactive password + captcha.
            passwordRequired = true;
            break;
        }
        if (pageData.errno !== 0) {
            return { success: false, error: `TeraboxComFolder: share list errno=${pageData.errno}` };
        }
        if (pageData.list.length === 0) break;

        for (const entry of pageData.list) {
            if (entry.isdir !== 0 || !entry.dlink) continue;
            items.push({ url: entry.dlink, name: entry.server_filename, referer: ctx.url });
        }
        // JD:486-492 - last page holds fewer than `num` items.
        if (pageData.list.length < MAX_ITEMS_PER_PAGE) break;
    }

    if (passwordRequired) {
        return {
            success: false,
            error: 'TeraboxComFolder: folder is password protected',
            password_required: true,
        };
    }
    if (items.length === 0) {
        return {
            success: false,
            error:
                ctx.jar.size === 0
                    ? 'TeraboxComFolder: requires Terabox cookies (`ndus`) in cookies.txt'
                    : 'TeraboxComFolder: no files found in share',
            ...(ctx.jar.size === 0 ? { auth_required: true } : {}),
        };
    }
    return { success: true, title: `Terabox ${params.surl}`, items };
}
