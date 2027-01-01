import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function xyouPublicUrl(url: string): string {
    return url.replace('members.xyou.com/', 'xyou.com/');
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: xyouPublicUrl(ctx.url) });
}
