/**
 * BdsmstreakCom resolver (bdsmstreak.com). Port of JDownloader's hoster/BdsmstreakCom.java: embed URLs are
 * rebuilt as /video/<id> pages (JD notes their embed URLs are broken), then the shared spec engine runs.
 */
// JD-SYNC: hoster/BdsmstreakCom.java:91-96, 117-135

import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function bdsmstreakVideoUrl(url: string): string {
    const m = /\/embed\/(\d+)/i.exec(url);
    return m ? `${new URL(url).origin}/video/${m[1]}` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: bdsmstreakVideoUrl(ctx.url) });
}
