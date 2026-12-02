/**
 * GooglePhotosCrawler decrypter (photos.google.com/share/...).
 * Port of JDownloader's decrypter/GooglePhotosCrawler.java:52-90:
 * Extracts the 22+ char photo/video IDs (`["<id>",["https...`) from a shared album and emits
 * `https://photos.google.com/share/<albumId>/photo/<itemId>?key=<key>` links (resolved by the
 * GooglePhotos hoster), falling back to direct googleusercontent media URLs when present.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: decrypter/GooglePhotosCrawler.java:62 - `["<id>",["https` item IDs. */
export function parseGooglePhotosShareIds(html: string): string[] {
    const ids: string[] = [];
    for (const m of html.matchAll(/\["([A-Za-z0-9_-]{22,})",\["https/g)) {
        if (!ids.includes(m[1])) ids.push(m[1]);
    }
    return ids;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, 'Accept-Language': 'en-gb, en;q=0.8' },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `GooglePhotosCrawler: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html) || 'Google Photos Album';
    const shareM = /\/share\/([A-Za-z0-9_-]+)\?key=([A-Za-z0-9_-]+)/.exec(pageUrl);
    const ids = parseGooglePhotosShareIds(html);
    const items: CrawlItem[] = [];

    if (shareM && ids.length > 0) {
        for (const id of ids) {
            items.push({
                url: `https://photos.google.com/share/${shareM[1]}/photo/${id}?key=${shareM[2]}`,
                name: id,
                referer: pageUrl,
            });
        }
        return { success: true, title, items };
    }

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
