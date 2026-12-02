/**
 * BigholestubeCom resolver. Port of JDownloader's hoster/BigholestubeCom.java: JD sets the age-gate cookie before it
 * loads the page (BigholestubeCom.java:89). The source and offline rules live in spec_overrides/adult_video.json.
 */
// JD-SYNC: hoster/BigholestubeCom.java:80-117
import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    ctx.jar.set('ageCookieRemember', '1');
    return resolveVideoSpec(ctx);
}
