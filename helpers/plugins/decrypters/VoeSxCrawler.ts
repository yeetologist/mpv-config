/**
 * VoeSxCrawler decrypter (141 domains).
 * Port of JDownloader's decrypter/VoeSxCrawler.java:
 * 1. `/folder/<id>` URLs paginate `?page=N` and emit one hoster link per 12-char file id (JD:109-190)
 * 2. Everything else is handed to the VoeSx hoster (JD:191-200)
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: decrypter/VoeSxCrawler.java:130 - file IDs are quoted 12-char paths. */
export function parseVoeFolderFileIds(html: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/([a-z0-9]{12})"/g)) {
        if (!seen.has(m[1])) {
            seen.add(m[1]);
            out.push(m[1]);
        }
    }
    return out;
}

/** JD-SYNC: decrypter/VoeSxCrawler.java:166-174 - highest `?page=` value in the pager. */
export function parseVoeFolderMaxPage(html: string, folderId: string): number {
    let maxPage = 1;
    const re = new RegExp(`/folder/${folderId}\\?page=(\\d+)`, 'g');
    for (const m of html.matchAll(re)) {
        const page = Number.parseInt(m[1], 10);
        if (page > maxPage) maxPage = page;
    }
    return maxPage;
}

/** JD-SYNC: decrypter/VoeSxCrawler.java:117-124 - `<h1>` folder title, folder id fallback. */
export function parseVoeFolderTitle(html: string, folderId: string): string {
    const m = /<h1[^>]*>([^<]+)<\/h1>/i.exec(html);
    return m ? m[1].trim() : folderId;
}

async function crawlFolder(ctx: PluginContext, folderId: string): Promise<DecrypterResult> {
    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    let title = folderId;
    let maxPage = 1;

    for (let page = 1; page <= maxPage; page++) {
        const pageUrl = page === 1 ? ctx.url : `${origin}/folder/${folderId}?page=${page}`;
        const resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (resp.status === 404) {
            return { success: false, error: 'VoeSxCrawler: folder not found (HTTP 404)' };
        }
        if (!resp.ok) {
            return { success: false, error: `VoeSxCrawler: folder HTTP ${resp.status}` };
        }
        const html = await resp.text();
        if (page === 1) {
            title = parseVoeFolderTitle(html, folderId);
            maxPage = parseVoeFolderMaxPage(html, folderId);
        }

        const fileIds = parseVoeFolderFileIds(html);
        if (fileIds.length === 0) break;
        let newItems = 0;
        for (const fileId of fileIds) {
            const url = `${origin}/${fileId}`;
            if (seen.has(url)) continue;
            seen.add(url);
            items.push({ url, referer: pageUrl });
            newItems++;
        }
        // JD stops when the pager ends or a page yields no new items.
        if (newItems === 0) break;
    }

    if (items.length === 0) {
        return { success: false, error: 'VoeSxCrawler: no files found in folder' };
    }
    return { success: true, title, items };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const folderM = /\/folder\/([a-zA-Z0-9]+)/i.exec(ctx.url);
    if (folderM) {
        return crawlFolder(ctx, folderM[1]);
    }

    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 12000,
    });
    const pageUrl = resp.ok ? resp.url || ctx.url : ctx.url;
    const html = resp.ok ? await resp.text() : '';
    const jsRedir = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/.exec(html);
    const target = jsRedir ? jsRedir[1] : pageUrl;
    return {
        success: true,
        items: [{ url: target, referer: pageUrl }],
    };
}
