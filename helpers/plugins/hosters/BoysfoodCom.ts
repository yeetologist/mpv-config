/**
 * BoysfoodCom resolver. Port of JDownloader's hoster/BoysfoodCom.java (requestFileInformation, lines 135-152): an
 * /embed/<id> URL is replaced by the /videos/<id>/<slug> page it points to, which must contain the same id. Direct
 * page URLs go straight to the spec engine.
 */
// JD-SYNC: hoster/BoysfoodCom.java:135-152
import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_RE = /^https?:\/\/[^/]+\/embed\/(\d+)\/?$/;

/** Finds the real video page link in an embed page; it must contain the embed id (JD: realVideoURL.contains(fid)). */
export function findBoysfoodVideoUrl(html: string, fid: string, pageUrl: string): string | null {
    const m = /(?:https?:\/\/[^/]+)?\/(?:free-porn-videos|videos)\/(\d+)\/([a-z0-9-]+)/.exec(html);
    if (!m?.[0].includes(fid)) return null;
    return new URL(m[0], pageUrl).toString();
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const embed = EMBED_RE.exec(ctx.url);
    if (!embed) return resolveVideoSpec(ctx);
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (!page.ok) return { success: false, error: `BoysfoodCom: HTTP ${page.status}` };
    const real = findBoysfoodVideoUrl(await page.text(), embed[1] ?? '', page.url || ctx.url);
    if (!real) return { success: false, error: 'BoysfoodCom: embed does not point to the video page' };
    return resolveVideoSpec({ ...ctx, url: real });
}
