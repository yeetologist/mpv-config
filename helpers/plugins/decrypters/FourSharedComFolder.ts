import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const entrySchema = schema.object({ id: schema.text, name: schema.optional(schema.unknown) });
const directorySchema = schema.object({
    curdirName: schema.optional(schema.unknown),
    info: schema.object({ files: schema.optional(schema.unknown), dirs: schema.optional(schema.unknown) }),
});

export const FOURSHARED_ORIGIN = 'https://www.4shared.com';

export function extractFourSharedDirId(rawUrl: string): string | null {
    try {
        const m = /\/(?:folder|minifolder|dir)\/([^/]+)/.exec(new URL(rawUrl).pathname);
        return m?.[1] ?? null;
    } catch {
        return null;
    }
}

export function parseFourSharedChangeDir(payload: unknown, origin = FOURSHARED_ORIGIN): CrawlItem[] {
    const data = schema.tryRead(payload, directorySchema);
    if (!data) return [];
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const file of schema.validItems(data.info.files, entrySchema)) {
        if (!file.id) continue;
        const name = typeof file.name === 'string' ? file.name : '';
        const url = `${origin}/file/${file.id}/${encodeURIComponent(name)}.html`;
        if (seen.has(url)) continue;
        seen.add(url);
        items.push(compact({ url, name: name || undefined }));
    }

    for (const dir of schema.validItems(data.info.dirs, entrySchema)) {
        if (!dir.id) continue;
        const name = typeof dir.name === 'string' ? dir.name : '';
        const url = `${origin}/folder/${dir.id}/${encodeURIComponent(name)}.html`;
        if (seen.has(url)) continue;
        seen.add(url);
        items.push(compact({ url, name: name || undefined }));
    }

    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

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
        payload = await schema.response(postResp);
    } catch {
        return { success: false, error: 'FourSharedComFolder: changeDir returned no JSON' };
    }

    const items = parseFourSharedChangeDir(payload);
    if (items.length === 0) {
        return { success: false, error: 'FourSharedComFolder: no files or subfolders' };
    }
    const curdirName = schema.read(payload, directorySchema).curdirName;
    return {
        success: true,
        title: typeof curdirName === 'string' && curdirName ? curdirName : ctx.entry.id,
        items,
    };
}
