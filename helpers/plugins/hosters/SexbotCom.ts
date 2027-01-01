import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_ID_RE = /\/embed\/(\d+)\/?$/;
const VIDEO_RE = /(?:https?:\/\/[^/]+)?\/video\/(\d+)\/([a-z0-9-]+)/;

export function sexbotVideoPath(html: string, embedId: string): string | undefined {
    const path = VIDEO_RE.exec(html)?.[0];
    return path?.includes(embedId) ? path : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const embedId = EMBED_ID_RE.exec(new URL(ctx.url).pathname)?.[1];
    if (!embedId) return resolveVideoSpec(ctx);
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'SexbotCom: video not found (HTTP 404)' };
    const path = sexbotVideoPath(await resp.text(), embedId);
    if (!path) return { success: false, error: 'SexbotCom: video not found' };
    return resolveVideoSpec({ ...ctx, url: new URL(path, resp.url || ctx.url).toString() });
}
