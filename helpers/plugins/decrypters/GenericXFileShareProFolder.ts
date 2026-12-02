/**
 * GenericXFileShareProFolder decrypter (34 XFS hoster folder/user pages).
 * Port of JDownloader's decrypter/GenericXFileShareProFolder.java:313-538:
 * Extracts 12-char FUID file links across XFS folder listings and follows the
 * `setPagination('.files_paging', ...)` AJAX pagination (`op/load/fld_id/usr_login|usr_id/token/page`).
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: decrypter/GenericXFileShareProFolder.java:313-320 - 12-char FUID paths. */
export function extractXfsLinks(html: string, pageUrl: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(
        /<a[^>]+href=["'](https?:\/\/[^"']+\/[a-z0-9]{12}(?:\/[^"']*)?)["'][^>]*>([^<]*)<\/a>/gi,
    )) {
        const u = unescapeHtml(m[1]).trim();
        if (u === pageUrl || seen.has(u)) continue;
        seen.add(u);
        items.push({ url: u, name: unescapeHtml(m[2]).trim() || undefined, referer: pageUrl });
    }
    return items;
}

export interface XfsPagination {
    op: string;
    usr_login?: string;
    usr_id?: string;
    fld_id: string;
    token?: string;
    total?: number;
}

/** JD-SYNC: decrypter/GenericXFileShareProFolder.java:491-531 - `setPagination`/`paging` JS config. */
export function parseXfsPagination(html: string): XfsPagination | null {
    const blob =
        /setPagination\('\.files_paging'[\s\S]*?\);/i.exec(html)?.[0] ??
        /paging\('\.files_paging'[\s\S]*?\);/i.exec(html)?.[0];
    if (!blob) return null;
    const op = /op:\s*'(\w+)'/.exec(blob)?.[1];
    const usr_login = /usr_login:\s*'(\w+)'/.exec(blob)?.[1];
    const usr_id = /usr_id:\s*'(\d+)'/.exec(blob)?.[1];
    const token = /token:\s*'(\w+)'/.exec(blob)?.[1];
    const totalStr = /total:\s*'(\d+)'/.exec(blob)?.[1];
    let fld_id = /fld_id:\s*'(\w+)'/.exec(blob)?.[1];
    if (op === 'user_public' && fld_id == null) fld_id = '';
    if (!op || (!usr_login && !usr_id) || fld_id == null) return null;
    return {
        op,
        usr_login,
        usr_id,
        fld_id,
        token,
        total: totalStr ? Number(totalStr) : undefined,
    };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `GenericXFileShareProFolder: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html) || 'XFS Folder';
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    const addItems = (found: CrawlItem[]): number => {
        let added = 0;
        for (const item of found) {
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            items.push(item);
            added++;
        }
        return added;
    };
    addItems(extractXfsLinks(html, pageUrl));

    const pagination = parseXfsPagination(html);
    if (pagination) {
        const query = new URLSearchParams({
            op: pagination.op,
            load: 'files',
            fld_id: pagination.fld_id,
        });
        if (pagination.usr_login) query.set('usr_login', pagination.usr_login);
        else if (pagination.usr_id) query.set('usr_id', pagination.usr_id);
        if (pagination.token) query.set('token', pagination.token);

        for (let page = 2; page <= 50; page++) {
            const body = new URLSearchParams(query);
            body.set('page', String(page));
            const pageResp = await fetchWithTimeout(pageUrl, {
                method: 'POST',
                jar: ctx.jar,
                headers: {
                    'User-Agent': DEFAULT_USER_AGENT,
                    Accept: '*/*',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: body.toString(),
                timeoutMs: 15000,
            });
            if (!pageResp.ok) break;
            const added = addItems(extractXfsLinks(await pageResp.text(), pageUrl));
            if (added === 0) break;
        }
    }

    if (items.length === 0) {
        return { success: false, error: 'GenericXFileShareProFolder: no files found in folder' };
    }
    return { success: true, title, items };
}
