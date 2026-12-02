/**
 * YouramateurpornCom resolver (youramateurporn.com/video/<slug>-<id>.html and /embed/<id>). Port of JDownloader's
 * hoster/YouramateurpornCom.java: an embed URL is read through the /video/dummy-<id>.html page (JD's workaround), then
 * the shared spec engine reads <source src="..." type='video/mp4'>.
 */
// JD-SYNC: hoster/YouramateurpornCom.java:104-151

import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function youramateurpornDummyUrl(url: string): string {
    const m = /^https?:\/\/[^/]+\/embed\/(\d+)/i.exec(url);
    return m ? `https://www.youramateurporn.com/video/dummy-${m[1]}.html` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: youramateurpornDummyUrl(ctx.url) });
}
