/**
 * FapalityCom resolver (fapality.com).
 * Port of JDownloader's hoster/FapalityCom.java: useEmbedWorkaround() is true, so an /embed/<id> URL is first turned
 * into the fake content URL https://<host>/<id>/ (KernelVideoSharingComV2.generateContentURLFromEmbedURLVideoID,
 * FUID_ONLY) and the KVS flow runs on that page. Other URLs pass through unchanged.
 * JD-SYNC hoster/FapalityCom.java:72-74, KernelVideoSharingComV2.java:220-252
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function fapalityContentUrl(url: string): string {
    const u = new URL(url);
    const m = /^\/embed\/(\d+)\/?$/i.exec(u.pathname);
    return m ? `https://${u.host}/${m[1]}/` : url;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: fapalityContentUrl(ctx.url) });
}
