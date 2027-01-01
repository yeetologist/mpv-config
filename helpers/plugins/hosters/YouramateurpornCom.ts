import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function youramateurpornDummyUrl(url: string): string {
    const m = /^https?:\/\/[^/]+\/embed\/(\d+)/i.exec(url);
    return m ? `https://www.youramateurporn.com/video/dummy-${m[1]}.html` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: youramateurpornDummyUrl(ctx.url) });
}
