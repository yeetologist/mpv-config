/**
 * FourSharedComFolder decrypter (4shared.com).
 * Port of JDownloader's decrypter/FourSharedComFolder.java:
 * the folder page is crawled via the JSON API `POST /web/accountActions/changeDir` with `dirId`.
 * Response shape: `{curdirName, info:{files:[{id,name,size}], dirs:[{id,name}]}}`.
 * Files -> /file/<id>/<encoded name>.html, subfolders -> /folder/<id>/<encoded name>.html.
 */
// JD-SYNC: decrypter/FourSharedComFolder.java:254-336 (crawlFolderNew API)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export const FOURSHARED_ORIGIN = 'https://www.4shared.com';

interface FourSharedEntry {
    id?: unknown;
    name?: unknown;
}

interface FourSharedPayload {
    curdirName?: unknown;
    info?: {
        files?: FourSharedEntry[];
        dirs?: FourSharedEntry[];
    };
}

/** Folder id from /folder|minifolder|dir/<id> (FourSharedComFolder.java:260-268). */
export function extractFourSharedDirId(rawUrl: string): string | null {
    try {
        const m = /\/(?:folder|minifolder|dir)\/([^/]+)/.exec(new URL(rawUrl).pathname);
        return m ? m[1] : null;
    } catch {
        return null;
    }
}

/** Files + subfolders from the changeDir payload (FourSharedComFolder.java:291-335). */
export function parseFourSharedChangeDir(payload: unknown, origin = FOURSHARED_ORIGIN): CrawlItem[] {
    if (!payload || typeof payload !== 'object') return [];
    const data = payload as FourSharedPayload;
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const file of data.info?.files ?? []) {
        if (typeof file.id !== 'string' || !file.id) continue;
        const name = typeof file.name === 'string' ? file.name : '';
        const url = `${origin}/file/${file.id}/${encodeURIComponent(name)}.html`;
        if (seen.has(url)) continue;
        seen.add(url);
        items.push({ url, name: name || undefined });
    }

    for (const dir of data.info?.dirs ?? []) {
        if (typeof dir.id !== 'string' || !dir.id) continue;
        const name = typeof dir.name === 'string' ? dir.name : '';
        const url = `${origin}/folder/${dir.id}/${encodeURIComponent(name)}.html`;
        if (seen.has(url)) continue;
        seen.add(url);
        items.push({ url, name: name || undefined });
    }

    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    // JD always loads the folder page first (offline / password / empty checks).
    let pageResp: Response;
    try {
        pageResp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    } catch (err) {
        return { success: false, error: `FourSharedComFolder: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (pageResp.status === 404) {
        return { success: false, error: 'FourSharedComFolder: folder not found (HTTP 404)' };
    }
    if (!pageResp.ok) {
        return { success: false, error: `FourSharedComFolder: HTTP ${pageResp.status}` };
    }

    const pageUrl = pageResp.url || ctx.url;
    const html = await pageResp.text();
    if (/The file link that you requested is not valid|This folder was deleted/i.test(html)) {
        return { success: false, error: 'FourSharedComFolder: folder offline' };
    }
    if (
        /This folder is no longer available because of a claim|>You need owner's permission to access this folder/i.test(
            html,
        )
    ) {
        return { success: false, error: 'FourSharedComFolder: folder offline' };
    }
    if (/class\s*=\s*"emptyFolderPlaceholder"/i.test(html)) {
        return { success: false, error: 'FourSharedComFolder: empty folder' };
    }
    if (/jsCheckAndStoreFolderPassword/i.test(html)) {
        return { success: false, error: 'FourSharedComFolder: folder is password protected', password_required: true };
    }

    let dirId = extractFourSharedDirId(pageUrl);
    if (!dirId) {
        dirId =
            /class\s*=\s*"jsItemDirId" value="([^"]*)"/i.exec(html)?.[1] ??
            /var currentDirId\s*=\s*'([^<>"']+)';/i.exec(html)?.[1] ??
            null;
    }
    if (!dirId) {
        return { success: false, error: 'FourSharedComFolder: folder id not found' };
    }

    const postResp = await fetchWithTimeout(`${FOURSHARED_ORIGIN}/web/accountActions/changeDir`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            Accept: 'text/html, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: pageUrl,
        },
        body: new URLSearchParams({ dirId }).toString(),
        timeoutMs: 15000,
    });
    if (!postResp.ok) {
        return { success: false, error: `FourSharedComFolder: changeDir HTTP ${postResp.status}` };
    }

    let payload: unknown = null;
    try {
        payload = await postResp.json();
    } catch {
        return { success: false, error: 'FourSharedComFolder: changeDir returned no JSON' };
    }

    const items = parseFourSharedChangeDir(payload);
    if (items.length === 0) {
        return { success: false, error: 'FourSharedComFolder: no files or subfolders' };
    }
    const curdirName = (payload as FourSharedPayload).curdirName;
    return {
        success: true,
        title: typeof curdirName === 'string' && curdirName ? curdirName : ctx.entry.id,
        items,
    };
}
