/**
 * GooglePhotosCrawler decrypter (photos.google.com/share/...).
 * Port of JDownloader's decrypter/GooglePhotosCrawler.java:
 * Extracts shared album video/media items -> lh3.googleusercontent.com `=dv` URLs.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `GooglePhotosCrawler: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const title = extractPageTitle(html) || 'Google Photos Album';
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const m of html.matchAll(/(https:\/\/video-downloads\.googleusercontent\.com\/[^"'\\\s]+)/gi)) {
        const u = m[1].replace(/\\u003d/g, '=').replace(/\\u0026/g, '&');
        if (!seen.has(u)) {
            seen.add(u);
            items.push({ url: u, name: `${title} #${items.length + 1}` });
        }
    }
    if (items.length === 0) {
        for (const m of html.matchAll(/(https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_-]{35,})/g)) {
            const u = `${m[1]}=dv`;
            if (!seen.has(u)) {
                seen.add(u);
                items.push({ url: u, name: `${title} #${items.length + 1}` });
            }
        }
    }

    if (items.length === 0) {
        return { success: false, error: 'GooglePhotosCrawler: no items found in shared album' };
    }
    return { success: true, title, items };
}
