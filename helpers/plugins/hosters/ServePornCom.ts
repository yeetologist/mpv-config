/**
 * ServePornCom resolver (7 domains).
 * Port of JDownloader's hoster/ServePornCom.java:
 * Extracts direct MP4/HLS stream or embedded player iframe.
 */
import { resolveGenericMedia } from '../../engines/generic_media.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveGenericMedia(ctx, { allowPlaywright: true });
}
