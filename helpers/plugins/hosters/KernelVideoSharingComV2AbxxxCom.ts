/**
 * KernelVideoSharingComV2AbxxxCom resolver (abxxx.com).
 * Port of JDownloader's useAPI() = true: the stream comes from /api/videofile.php renditions, not the player page.
 * JD-SYNC hoster/KernelVideoSharingComV2AbxxxCom.java:38-41 ; KernelVideoSharingComV2.java:1948-2018
 */
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { kvsVideoFileResolve } from '../kvs_shared.ts';

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsVideoFileResolve(ctx);
}
