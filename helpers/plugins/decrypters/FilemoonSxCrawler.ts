/**
 * FilemoonSxCrawler decrypter (17 domains: filemoon.*, byse*, f51rm.com, etc.).
 * Port of JDownloader's decrypter/FilemoonSxCrawler.java:102-117:
 * JD rewrites non-`/d|e/` paths to `/e/<id>` and hands the link to the BysejikuarCom hoster
 * (subtitle crawling is hard-disabled upstream).
 */
import { extractEmbedIframes } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: decrypter/FilemoonSxCrawler.java:80-107 - `/(d|e|[a-z]{4})/<id>` -> `/e/<id>`. */
export function normalizeFilemoonUrl(rawUrl: string): string {
    const m = /\/(d|e|[a-z]{4})\/([a-z0-9]+(?:\/[^/]+)?)/i.exec(rawUrl);
    if (!m) return rawUrl;
    if (m[1] === 'd' || m[1] === 'e') return rawUrl;
    return rawUrl.replace(`/${m[1]}/`, '/e/');
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const targetUrl = normalizeFilemoonUrl(ctx.url);
    if (targetUrl !== ctx.url) {
        return { success: true, items: [{ url: targetUrl, referer: ctx.url }] };
    }

    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 12000,
    });
    const pageUrl = resp.ok ? resp.url || ctx.url : ctx.url;
    if (resp.ok) {
        const html = await resp.text();
        const iframes = extractEmbedIframes(html, pageUrl);
        if (iframes.length > 0) {
            return {
                success: true,
                items: iframes.map((u) => ({ url: u, referer: pageUrl })),
            };
        }
    }
    return { success: true, items: [{ url: pageUrl, referer: ctx.url }] };
}
