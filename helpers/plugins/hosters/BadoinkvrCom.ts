/**
 * BadoinkvrCom resolver (7 domains: badoinkvr.com, kinkvr.com, babevr.com, vrcosplayx.com, 18vr.com, povr.com).
 * Port of JDownloader's hoster/BadoinkvrCom.java:
 * Extracts stream URL (supports trailer/preview or authenticated full video via cookies.txt).
 */
import { resolveGenericMedia } from '../../engines/generic_media.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const res = await resolveGenericMedia(ctx, { allowPlaywright: false });
    if (res.success) return res;
    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'BadoinkvrCom: account cookies required for full video (add to cookies.txt)',
            auth_required: true,
        };
    }
    return res;
}
