/**
 * KernelVideoSharingFinevidsXxx resolver (finevids.xxx).
 * Port of JDownloader's getDllink() override: first `src: '<http...mp4|flv>'` in the page, then
 * `<source src="..." type="video/mp4">`, and only then the regular KVS flashvars.
 * JD-SYNC hoster/KernelVideoSharingFinevidsXxx.java:61-76
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { playResult } from '../kvs_shared.ts';

export function extractFinevidsDirectUrl(html: string): string | undefined {
    return (
        /src:\s*'(http[^']+\.(?:flv|mp4))'/.exec(html)?.[1] ??
        /<source src="(https?:\/\/[^"]+)" type="video\/mp4/.exec(html)?.[1]
    );
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const pageUrl = resp.url || ctx.url;
    const direct = resp.ok ? extractFinevidsDirectUrl(await resp.text()) : undefined;
    return direct ? playResult(ctx, direct, pageUrl) : kvsResolve(ctx);
}
