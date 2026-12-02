/**
 * PornvideohostCom decrypter (pornvideost.com, /video/<slug>). Port of JDownloader's decrypter/PornvideohostCom.java:
 * the page source is cleaned of the empty "/embed/#" and doubled "/embed//" placeholders (getParseSource) before the
 * PornEmbedParser scan, and a page carrying the "/embed//" placeholder, or a redirect to /404.php, is offline.
 * JD-SYNC decrypter/PornvideohostCom.java:74-85 (isOffline), decrypter/PornvideohostCom.java:88-94 (getParseSource)
 */
import { looksOffline } from '../../engines/generic_media.ts';
import { parsePornEmbedHtml } from '../../engines/porn_embed.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec } from '../../lib/spec_loader.ts';

/** JD getParseSource(): the placeholder embed paths are removed/normalised before the link scan. */
export function normalizePornvideostSource(html: string): string {
    return html.replaceAll('/embed/#', '').replaceAll('/embed//', '/embed/');
}

/** JD isOffline(): the empty embed placeholder, or the redirect target /404.php. */
export function isPornvideostOffline(pageUrl: string, html: string): boolean {
    return pageUrl.includes('/404.php') || html.includes('/embed//"');
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: `${ctx.entry.id}: page not found (HTTP 404)` };
    if (!resp.ok) return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (isPornvideostOffline(pageUrl, html)) return { success: false, error: `${ctx.entry.id}: video offline` };
    const { title, items } = parsePornEmbedHtml(
        normalizePornvideostSource(html),
        pageUrl,
        ctx.host,
        getPluginSpec('decrypter', ctx.entry.id),
    );
    // A decrypter never emits its own page (chain.ts would loop back into this plugin).
    const found: CrawlItem[] = items.filter((item) => item.url !== pageUrl);
    if (found.length === 0) {
        return {
            success: false,
            error: looksOffline(html)
                ? `${ctx.entry.id}: video offline or removed`
                : `${ctx.entry.id}: no embedded videos found`,
        };
    }
    return { success: true, title, items: found };
}
