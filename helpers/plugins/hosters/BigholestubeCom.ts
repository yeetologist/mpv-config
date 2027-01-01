import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    ctx.jar.set('ageCookieRemember', '1');
    return resolveVideoSpec(ctx);
}
