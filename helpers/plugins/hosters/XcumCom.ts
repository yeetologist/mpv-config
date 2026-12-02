/**
 * XcumCom resolver (xcum.com). Port of JDownloader's useEmbedWorkaround(): an /embed/<fuid> URL is run on the content
 * page https://<host>/v/<fuid>/ instead (JD-SYNC hoster/XcumCom.java:64-75, KernelVideoSharingComV2.java:766-775).
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { embedWorkaroundUrl } from '../kvs_embed.ts';

export function xcumContentUrl(url: string): string {
    return embedWorkaroundUrl(url, '/v/');
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: xcumContentUrl(ctx.url) });
}
