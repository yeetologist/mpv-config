/**
 * PervcityCom resolver (6 domains: pervcity.com, analoverdose.com, bangingbeauties.com, etc.).
 * Port of JDownloader's hoster/PervcityCom.java:
 * Extracts video stream with optional cookie authentication via cookies.txt.
 */
import { resolveGenericMedia } from '../../engines/generic_media.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const res = await resolveGenericMedia(ctx, { allowPlaywright: false });
    if (res.success) return res;
    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'PervcityCom: account cookies required (add to cookies.txt)',
            auth_required: true,
        };
    }
    return res;
}
