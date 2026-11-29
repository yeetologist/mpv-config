/**
 * FilemoonSxCrawler decrypter (17 domains: filemoon.*, byse*, f51rm.com, etc.).
 * Port of JDownloader's decrypter/FilemoonSxCrawler.java:
 * Unwraps nested Filemoon/Byse iframe src or delegates directly to BysejikuarCom hoster.
 */
import { extractEmbedIframes } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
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
