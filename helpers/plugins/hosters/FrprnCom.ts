/**
 * FrprnCom resolver (frprn.com).
 * Port of JDownloader's hoster/FrprnCom.java: getContentURL() always returns https://frprn.com/embed/<fuid>,
 * so the KVS flow runs on the embed page whatever video URL was added.
 * JD-SYNC hoster/FrprnCom.java:66-68, hoster/FrprnCom.java:52
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function frprnContentUrl(url: string): string {
    const m = /^\/(?:videos|embed)\/(\d+)\//i.exec(new URL(url).pathname);
    return m ? `https://frprn.com/embed/${m[1]}` : url;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: frprnContentUrl(ctx.url) });
}
