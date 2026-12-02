/**
 * KernelVideoSharingFapnowXxx resolver (fapnow.xxx).
 * Port of JDownloader's isOfflineWebsite() override: if the returned page no longer contains the requested video id
 * (redirect to another clip), the link is offline, so the KVS flow never plays a different video.
 * JD-SYNC hoster/KernelVideoSharingFapnowXxx.java:57-70
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function fapnowIsOffline(pageUrl: string, html: string): boolean {
    const fid = /\/videos?\/(\d+)/i.exec(new URL(pageUrl).pathname)?.[1];
    return !fid || !html.includes(fid);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.ok && fapnowIsOffline(resp.url || ctx.url, await resp.text())) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    return kvsResolve(ctx);
}
