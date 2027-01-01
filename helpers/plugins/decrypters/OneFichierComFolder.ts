import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function parseOneFichierFolderHtml(html: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/href=["'](https?:\/\/1fichier\.com\/\?[a-z0-9]{10,24})["'][^>]*>([^<]*)</gi)) {
        if (seen.has(required(m[1]))) continue;
        seen.add(required(m[1]));
        items.push(compact({ url: required(m[1]), name: required(m[2]).trim() || undefined }));
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'OneFichierComFolder: folder not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `OneFichierComFolder: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const items = parseOneFichierFolderHtml(html);
    if (items.length === 0) {
        return { success: false, error: 'OneFichierComFolder: no files found in folder' };
    }
    return { success: true, title: extractPageTitle(html) || '1fichier Folder', items };
}
