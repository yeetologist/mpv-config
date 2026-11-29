/**
 * SexCakeCom resolver (11 domains).
 * Port of JDownloader's hoster/SexCakeCom.java:
 * Extracts direct MP4/HLS stream or embedded player iframe.
 */
import { resolveGenericMedia } from '../../engines/generic_media.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveGenericMedia(ctx, { allowPlaywright: true });
}
