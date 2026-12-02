/**
 * SmutrComCrawler decrypter (smutr.com, /v/<id>). Port of JDownloader's decrypter/SmutrComCrawler.java: removed videos
 * are offline, a redirect to another site is the result itself, a clips4sale embed marks the clip premium-only and
 * replaces every other result, and otherwise the PornEmbedParser flow runs.
 * JD-SYNC decrypter/SmutrComCrawler.java:84-95 (isOffline), decrypter/SmutrComCrawler.java:98-107 (decryptIt)
 */
import { looksOffline } from '../../engines/generic_media.ts';
import { parsePornEmbedHtml } from '../../engines/porn_embed.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec } from '../../lib/spec_loader.ts';

const SMUTR_HOST = 'smutr.com';
/** JD isOffline(): the removed-video notice. */
const REMOVED = />\s*This video has been removed/;
/** JD decryptIt(): the clips4sale embed that a premium-only clip points to. */
const PREMIUM_EMBED = /(https?:\/\/embed\.clips4sale\.com\/clip\/\d+)/;

export function clips4saleEmbed(html: string): string | undefined {
    return PREMIUM_EMBED.exec(html)?.[1];
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: `${ctx.entry.id}: video not found (HTTP 404)` };
    if (!resp.ok) return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (pageUrl.includes('/404.php') || REMOVED.test(html)) {
        return { success: false, error: `${ctx.entry.id}: video offline or removed` };
    }
    // JD returnRedirectToUnsupportedLinkAsResult: a redirect away from the site is the result.
    const host = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (host !== SMUTR_HOST) return { success: true, items: [{ url: pageUrl }] };

    const premium = clips4saleEmbed(html);
    if (premium) return { success: true, items: [{ url: premium, referer: pageUrl }] };

    const { title, items } = parsePornEmbedHtml(html, pageUrl, ctx.host, getPluginSpec('decrypter', ctx.entry.id));
    if (items.length === 0) {
        return {
            success: false,
            error: looksOffline(html)
                ? `${ctx.entry.id}: video offline or removed`
                : `${ctx.entry.id}: no embedded videos found`,
        };
    }
    return { success: true, title, items };
}
