/**
 * YourporntubeCom resolver (yourporntube.com/video/<id>/<slug> and /embed/<20 hex>). Port of JDownloader's
 * hoster/YourporntubeCom.java. Normal pages use the spec engine's <source type=video/mp4> regex. For an embed, JD reads
 * the embed page first; if its source lacks the md5=/expires= signature (or is missing), the original /video/ page
 * linked from the embed is loaded and its source is used instead.
 */
// JD-SYNC: hoster/YourporntubeCom.java:124-205

import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_RE = /^https?:\/\/[^/]+\/embed\/[a-f0-9]{20}/i;

export function yourporntubeDirectUrl(html: string): string | null {
    return /<source src="(https?:\/\/[^"]+)" type=.video\/mp4./i.exec(html)?.[1] ?? null;
}

export function yourporntubeOriginalPath(html: string): string | null {
    return /\/video\/\d+(?:\/[a-z0-9-]+\/?)?/i.exec(html)?.[0] ?? null;
}

async function getHtml(url: string): Promise<{ url: string; html: string }> {
    const resp = await fetchWithTimeout(url, { headers: { 'User-Agent': DEFAULT_USER_AGENT }, timeoutMs: 15000 });
    return { url: resp.url || url, html: await resp.text() };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (!EMBED_RE.test(ctx.url)) return resolveVideoSpec(ctx);
    let page = await getHtml(ctx.url);
    let direct = yourporntubeDirectUrl(page.html);
    if (!direct || !/md5=/i.test(direct) || !/expires=/i.test(direct)) {
        const path = yourporntubeOriginalPath(page.html);
        if (path) {
            page = await getHtml(new URL(path, page.url).toString());
            direct = yourporntubeDirectUrl(page.html);
        }
    }
    if (!direct) return { success: false, error: 'YourporntubeCom: no playable stream found' };
    return { success: true, url: direct, referer: page.url, headers: { Referer: page.url } };
}
