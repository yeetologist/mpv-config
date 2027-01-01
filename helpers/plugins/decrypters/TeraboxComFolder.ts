import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { extractTeraboxShortUrl } from '../hosters/TeraboxCom.ts';

export interface TeraboxShareParams {
    surl: string;
    dir: string | null;
    fsid: string | null;
}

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

export function parseTeraboxListPage(payload: unknown): TeraboxListPage {
    const record = schema.tryRead(
        payload,
        schema.object({ errno: schema.optional(schema.unknown), list: schema.optional(schema.unknown) }),
    );
    if (!record) return { errno: -1, list: [] };
    const errno = typeof record.errno === 'number' ? record.errno : Number.parseInt(String(record.errno ?? ''), 10);
    const list = schema.validItems(
        record.list,
        schema.object({
            isdir: schema.optional(schema.number),
            dlink: schema.optional(schema.text),
            server_filename: schema.optional(schema.text),
            fs_id: schema.optional(schema.number),
        }),
    );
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
        const pageData = parseTeraboxListPage(await schema.response(resp));
        if (pageData.errno === -9) {
            passwordRequired = true;
            break;
        }
        if (pageData.errno !== 0) {
            return { success: false, error: `TeraboxComFolder: share list errno=${pageData.errno}` };
        }
        if (pageData.list.length === 0) break;

        for (const entry of pageData.list) {
            if (entry.isdir !== 0 || !entry.dlink) continue;
            items.push(compact({ url: entry.dlink, name: entry.server_filename, referer: ctx.url }));
        }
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
