/**
 * XyouCom resolver (xyou.com/<lang>/s<n>/episode/<id>). Port of JDownloader's hoster/XyouCom.java free path: JD fetches
 * members.xyou.com URLs on the public host when no account is set. The player regexes are the shared spec engine's
 * (hoster:XyouCom override).
 */
// JD-SYNC: hoster/XyouCom.java:79-105

import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function xyouPublicUrl(url: string): string {
    return url.replace('members.xyou.com/', 'xyou.com/');
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveVideoSpec({ ...ctx, url: xyouPublicUrl(ctx.url) });
}
