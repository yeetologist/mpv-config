/**
 * XbabeCom resolver (xbabe.com). Port of JDownloader's getDllink() workaround: the `<source type="video/mp4">` tags
 * are read and the highest quality wins, because the generic flashvars can point at preview clips
 * (JD-SYNC hoster/XbabeCom.java:78-108). Without source tags the generic KVS flow runs.
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { playResult } from '../kvs_shared.ts';

export function extractXbabeSourceUrl(html: string): string | undefined {
    const byHeight = new Map<number, string>();
    for (const [tag] of html.matchAll(/<source[^>]*src=.*?[^>]*type="video\/mp4"[^>]*>/g)) {
        const url = /src="(http[^"]+)/.exec(tag)?.[1];
        if (!url) continue;
        const digits = /title="(\d+)p"/.exec(tag)?.[1] ?? /(\d+)p\.mp4/.exec(url)?.[1];
        const height = digits ? Number.parseInt(digits, 10) : tag.includes('data-fluid-hd') ? 720 : -1;
        byHeight.set(height, url);
    }
    let best: [number, string] | undefined;
    for (const [height, url] of byHeight) {
        if (height > 0 && (!best || height > best[0])) best = [height, url];
    }
    return best?.[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.ok) {
        const src = extractXbabeSourceUrl(await resp.text());
        if (src) return playResult(ctx, src, resp.url || ctx.url);
    }
    return kvsResolve(ctx);
}
