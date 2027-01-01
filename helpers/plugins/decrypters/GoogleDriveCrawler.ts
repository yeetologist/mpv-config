import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function parseGDriveFolderHtml(html: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const m of html.matchAll(/data-id=["']([A-Za-z0-9_-]{20,})["'][^>]*>([\s\S]{0,600}?)<\/div>/gi)) {
        const id = required(m[1]);
        if (seen.has(id)) continue;
        seen.add(id);
        const nameM = /data-tooltip=["']([^"']+)["']|aria-label=["']([^"']+)["']/i.exec(required(m[2]));
        const name = (nameM?.[1] || nameM?.[2] || id).trim();
        items.push({ url: `https://drive.google.com/file/d/${id}/view`, name });
    }

    if (items.length === 0) {
        for (const m of html.matchAll(/\/file\/d\/([A-Za-z0-9_-]{20,})/g)) {
            if (seen.has(required(m[1]))) continue;
            seen.add(required(m[1]));
            items.push(compact({ url: `https://drive.google.com/file/d/${m[1]}/view`, name: m[1] }));
        }
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const folderM = /\/folders\/([A-Za-z0-9_-]{15,})|[?&]id=([A-Za-z0-9_-]{15,})/.exec(ctx.url);
    const folderId = folderM?.[1] || folderM?.[2];
    const targetUrl = folderId
        ? `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`
        : ctx.url;

    const resp = await fetchWithTimeout(targetUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `GoogleDriveCrawler: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const items = parseGDriveFolderHtml(html);
    if (items.length === 0) {
        return { success: false, error: 'GoogleDriveCrawler: no files found in folder (may require Google cookies)' };
    }
    return {
        success: true,
        title: extractPageTitle(html) || `Google Drive Folder ${folderId || ''}`.trim(),
        items,
    };
}
