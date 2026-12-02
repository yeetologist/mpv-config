/**
 * HqwoCc resolver (hqwo.cc/player/<32 hex>).
 * Port of JDownloader's hoster/HqwoCc.java:
 * 1. Follow the '<origin>/runplayer/...' continuation link when the player page has one (Java lines 95-98).
 * 2. Best non-HLS entry of the `play([...])` list (Java lines 100-142).
 * 3. Else the highest-height protocol-relative `//host/.../<height>.mp4` (Java lines 144-151).
 */
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { absoluteUrl, jsSourceEntries, pickBestJdSource } from '../jd_sources.ts';

export function pickHqwoSource(html: string, pageUrl: string): string | undefined {
    const list = /play\((\[.*?\])/.exec(html)?.[1];
    const best = list ? pickBestJdSource(jsSourceEntries(list, 'file')) : undefined;
    if (best) return absoluteUrl(best, pageUrl);

    let bestUrl: string | undefined;
    let bestHeight = 0;
    for (const m of html.matchAll(/(\/\/[^"]+\/\d+\.mp4)/g)) {
        const height = Number(/(\d+)\.mp4$/.exec(m[1])?.[1] ?? 0);
        if (height > bestHeight) {
            bestHeight = height;
            bestUrl = m[1];
        }
    }
    return bestUrl ? absoluteUrl(bestUrl, pageUrl) : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const first = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (first.status === 404) return { success: false, error: 'HqwoCc: video not found (HTTP 404)' };
    if (!first.ok) return { success: false, error: `HqwoCc: HTTP ${first.status}` };
    let pageUrl = first.url || ctx.url;
    let html = await first.text();

    const cont = /'(https?:\/\/[^/]+\/runplayer\/[^<>"']+)'/.exec(html)?.[1];
    if (cont) {
        const next = await fetchWithTimeout(cont, { jar: ctx.jar, headers: { Referer: pageUrl }, timeoutMs: 15000 });
        if (next.ok) {
            pageUrl = next.url || cont;
            html = await next.text();
        }
    }
    const url = pickHqwoSource(html, pageUrl);
    if (!url) return { success: false, error: 'HqwoCc: no playable stream found' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
