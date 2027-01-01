import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function aporntvVideoPageUrl(url: string): string {
    const m = /\/embed\/(\d+)/i.exec(url);
    return m ? `${new URL(url).origin}/video/-${m[1]}.html` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: aporntvVideoPageUrl(ctx.url) });
}
