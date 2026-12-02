/**
 * UpskirtTv resolver (upskirt.tv/play/<id>[/<slug>]). Port of JDownloader's hoster/UpskirtTv.java: the stream list is
 * POSTed to api.upskirt.tv/hls and the highest labelled quality is used.
 */
// JD-SYNC: hoster/UpskirtTv.java:123-188

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function pickUpskirtSource(json: string): string | undefined {
    let data: unknown;
    try {
        data = JSON.parse(json);
    } catch {
        return undefined;
    }
    const list = (data as { mp4?: unknown } | null)?.mp4;
    if (!Array.isArray(list)) return undefined;
    let bestUrl: string | undefined;
    let bestQuality = -1;
    for (const entry of list as { src?: unknown; title?: unknown }[]) {
        const url = typeof entry?.src === 'string' ? entry.src : undefined;
        if (!url) continue;
        const title = typeof entry.title === 'string' ? entry.title : '';
        const q = /(\d+)p/.exec(title)?.[1] ?? /\/(\d+)p\.mp4/.exec(url)?.[1];
        if (q === undefined) {
            bestUrl ??= url; // JD: first unlabelled entry is the fallback
            continue;
        }
        if (Number(q) > bestQuality) {
            bestQuality = Number(q);
            bestUrl = url;
        }
    }
    return bestUrl;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /\/play\/(\d+)/.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'UpskirtTv: unrecognised URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404 || page.status === 410) return { success: false, error: 'UpskirtTv: video not found' };
    const pageUrl = page.url || ctx.url;
    const api = await fetchWithTimeout('https://api.upskirt.tv/hls', {
        method: 'POST',
        body: `id=${fid}`,
        jar: ctx.jar,
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
        timeoutMs: 15000,
    });
    const url = pickUpskirtSource(await api.text());
    if (!url) return { success: false, error: 'UpskirtTv: no stream in HLS list' };
    const slug = /\/play\/\d+\/([a-z0-9-]+)/i.exec(ctx.url)?.[1];
    return {
        success: true,
        url,
        name: slug ? `${slug.replace(/-/g, ' ').trim()}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
