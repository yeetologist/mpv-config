/**
 * GenericXFileShareProFolder decrypter (34 XFS hoster folder/user pages).
 * Port of JDownloader's decrypter/GenericXFileShareProFolder.java:
 * Extracts 12-char FUID file links across XFS folder listings.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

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

    for (const m of html.matchAll(
        /<a[^>]+href=["'](https?:\/\/[^"']+\/[a-z0-9]{12}(?:\/[^"']*)?)["'][^>]*>([^<]*)<\/a>/gi,
    )) {
        const u = unescapeHtml(m[1]).trim();
        if (u === pageUrl || seen.has(u)) continue;
        seen.add(u);
        items.push({ url: u, name: unescapeHtml(m[2]).trim() || undefined, referer: pageUrl });
    }

    if (items.length === 0) {
        return { success: false, error: 'GenericXFileShareProFolder: no files found in folder' };
    }
    return { success: true, title, items };
}
