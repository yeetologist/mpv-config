/**
 * KernelVideoSharingHdzogCom resolver (hdzog.com, videohdzog.com, hdzog.tube).
 * Port of JDownloader's useAPI() = true: the stream comes from /api/videofile.php renditions (see kvs_shared.ts).
 * JD-SYNC hoster/KernelVideoSharingHdzogCom.java:63-66 ; KernelVideoSharingComV2.java:1948-2018
 */
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { kvsVideoFileResolve } from '../kvs_shared.ts';

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsVideoFileResolve(ctx);
}
