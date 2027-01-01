import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_RE = /^https?:\/\/[^/]+\/embed\/(\d+)\/?$/;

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
