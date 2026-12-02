/**
 * TurbostreamTv resolver (turbostream.tv).
 * Port of JDownloader's hoster/TurbostreamTv.java:107-177: free playback is
 * `/stream.php?id=<fid>&type=video` with the id taken from `/watch.php?id=<fid>`.
 * JD-SYNC: hoster/TurbostreamTv.java:107-177
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractTurbostreamFid(url: string): string | null {
    return /\/watch\.php\?id=(\d+)/.exec(url)?.[1] ?? null;
}

export function buildTurbostreamStreamUrl(origin: string, fid: string): string {
    return `${origin}/stream.php?id=${fid}&type=video`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractTurbostreamFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'TurbostreamTv: video id not found in URL' };
    }

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'TurbostreamTv: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `TurbostreamTv: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*Video not found/.test(html)) {
        return { success: false, error: 'TurbostreamTv: video offline or removed' };
    }

    return {
        success: true,
        url: buildTurbostreamStreamUrl(new URL(pageUrl).origin, fid),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
