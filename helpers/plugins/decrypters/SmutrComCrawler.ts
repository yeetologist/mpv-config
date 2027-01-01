import { looksOffline } from '../../engines/generic_media.ts';
import { parsePornEmbedHtml } from '../../engines/porn_embed.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec } from '../../lib/spec_loader.ts';

const SMUTR_HOST = 'smutr.com';
const REMOVED = />\s*This video has been removed/;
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
    return compact({ success: true, title, items });
}
