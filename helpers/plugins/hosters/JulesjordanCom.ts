/**
 * JulesjordanCom resolver (6 domains: julesjordan.com, manuelferrara.com, girlgirl.com, etc.).
 * Port of JDownloader's hoster/JulesjordanCom.java:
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
            error: 'JulesjordanCom: account cookies required (add to cookies.txt)',
            auth_required: true,
        };
    }
    return res;
}
