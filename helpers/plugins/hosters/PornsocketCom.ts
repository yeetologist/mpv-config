import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_RE = /^https?:\/\/[^/]+\/embed\/[a-f0-9]+/i;
const VIDEO_RE = /https?:\/\/[^/]+\/video\/\d+(?:\/[a-z0-9-]+)?/;

export function pornsocketVideoPage(html: string): string | undefined {
    return VIDEO_RE.exec(html)?.[0];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (!EMBED_RE.test(ctx.url)) return resolveVideoSpec(ctx);
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'PornsocketCom: video not found (HTTP 404)' };
    const videoPage = pornsocketVideoPage(await resp.text());
    if (!videoPage) return { success: false, error: 'PornsocketCom: video not found' };
    return resolveVideoSpec({ ...ctx, url: videoPage });
}
