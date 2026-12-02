/**
 * KinkCom resolver (kink.com/shoot/<id>), anonymous trailer path.
 * Port of JDownloader's hoster/KinkCom.java (handleDownload without an account): the page's `data-setup` JSON holds
 * `trailer.sources[]` with {resolution, url}; the highest resolution wins, first entry on ties (Java lines 138-186).
 * The full video needs a premium account and is not reproduced.
 */
import { unescapeHtml } from '../../lib/html.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function pickKinkTrailer(html: string): { url: string; title?: string } | undefined {
    const raw = /data-setup="([^"]+)/.exec(html)?.[1];
    if (!raw) return undefined;
    let json: unknown;
    try {
        json = JSON.parse(unescapeHtml(raw));
    } catch {
        return undefined;
    }
    const data = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
    const trailer =
        typeof data.trailer === 'object' && data.trailer !== null ? (data.trailer as Record<string, unknown>) : {};
    const list: unknown[] = Array.isArray(trailer.sources) ? trailer.sources : [];
    let best: { url: string; height: number } | undefined;
    for (const s of list) {
        if (typeof s !== 'object' || s === null) continue;
        const src = s as { resolution?: unknown; url?: unknown };
        if (typeof src.url !== 'string' || typeof src.resolution !== 'number') continue;
        if (!best || src.resolution > best.height) best = { url: src.url, height: src.resolution };
    }
    if (!best) return undefined;
    return { url: best.url, title: typeof data.title === 'string' ? data.title : undefined };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const page = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:88.0) Gecko/20100101 Firefox/88.0' },
        timeoutMs: 15000,
    });
    if (page.status === 404) return { success: false, error: 'KinkCom: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `KinkCom: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const trailer = pickKinkTrailer(await page.text());
    if (!trailer) {
        return {
            success: false,
            error: 'KinkCom: no trailer stream (full video needs a premium account)',
            auth_required: true,
        };
    }
    return { success: true, url: trailer.url, name: trailer.title, referer: pageUrl, headers: { Referer: pageUrl } };
}
