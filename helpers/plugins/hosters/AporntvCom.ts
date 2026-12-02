/**
 * AporntvCom resolver (aporntv.com). Port of JDownloader's hoster/AporntvCom.java: embed URLs are
 * turned into /video/-<id>.html pages before the <source src type=video/mp4> lookup, then the shared spec engine runs.
 */
// JD-SYNC: hoster/AporntvCom.java:81-82, 107-138

import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function aporntvVideoPageUrl(url: string): string {
    const m = /\/embed\/(\d+)/i.exec(url);
    return m ? `${new URL(url).origin}/video/-${m[1]}.html` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: aporntvVideoPageUrl(ctx.url) });
}
