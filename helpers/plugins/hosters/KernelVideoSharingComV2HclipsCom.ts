/**
 * KernelVideoSharingComV2HclipsCom resolver (hclips.com, videohclips.com, privatehomeclips.com).
 * Port of JDownloader's useEmbedWorkaround() = true: their /embed/<fuid> URLs are broken, so JD builds the fake content URL
 * `https://<host>/videos/dummystring-<fuid>` (generateContentURLFromEmbedURLVideoID, VIDEOS_SLUG_FUID_AT_END) and runs the KVS flow on it.
 * JD-SYNC hoster/KernelVideoSharingComV2HclipsCom.java:56-65 ; KernelVideoSharingComV2.java:220-252, 769-775
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function hclipsContentUrl(url: string): string {
    const u = new URL(url);
    const m = /^\/embed\/(\d+)\/?$/i.exec(u.pathname);
    return m ? `https://${u.host}/videos/dummystring-${m[1]}` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: hclipsContentUrl(ctx.url) });
}
