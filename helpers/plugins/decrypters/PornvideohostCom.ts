import { looksOffline } from '../../engines/generic_media.ts';
import { parsePornEmbedHtml } from '../../engines/porn_embed.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec } from '../../lib/spec_loader.ts';

export function normalizePornvideostSource(html: string): string {
    return html.replaceAll('/embed/#', '').replaceAll('/embed//', '/embed/');
}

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
    const found: CrawlItem[] = items.filter((item) => item.url !== pageUrl);
    if (found.length === 0) {
        return {
            success: false,
            error: looksOffline(html)
                ? `${ctx.entry.id}: video offline or removed`
                : `${ctx.entry.id}: no embedded videos found`,
        };
    }
    return compact({ success: true, title, items: found });
}
