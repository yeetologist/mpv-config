/**
 * CumcamsCc resolver. Port of JDownloader's hoster/CumcamsCc.java: the play page gives a data-token, the
 * /api/video/<id>?token= endpoint returns an HTML player snippet, and its <source> is an HLS playlist.
 */
// JD-SYNC: hoster/CumcamsCc.java:107-167
import { unescapeHtml } from '../../lib/html.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'https://cumcams.cc';

export function findCumcamsHls(html: string): string | null {
    const raw = /<source[^>]*src="(https?:\/\/[^"]+\.m3u8[^"]*)"/.exec(html)?.[1];
    return raw ? unescapeHtml(raw) : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /cumcams\.cc\/video\/(\d+)/i.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'CumcamsCc: unsupported URL' };
    const playUrl = `${ORIGIN}/video/${fid}/play`;
    const play = await fetchWithTimeout(playUrl, { jar: ctx.jar, timeoutMs: 15000 });
    if (play.status === 404) return { success: false, error: 'CumcamsCc: video not found (HTTP 404)' };
    const playHtml = await play.text();
    if (/data-dmca="([^"]+)"/.test(playHtml)) return { success: false, error: 'CumcamsCc: video taken down (DMCA)' };
    const token = /id="play_button"[^>]*data-token="([^"]+)"/.exec(playHtml)?.[1];
    if (!token) return { success: false, error: 'CumcamsCc: play token not found (plugin defect)' };

    const api = await fetchWithTimeout(`${ORIGIN}/api/video/${fid}?token=${encodeURIComponent(token)}`, {
        jar: ctx.jar,
        headers: { Accept: '*/*', Referer: playUrl },
        timeoutMs: 15000,
    });
    if (api.status === 404) return { success: false, error: 'CumcamsCc: video not found (HTTP 404)' };
    const apiHtml = await api.text();
    const hls = findCumcamsHls(apiHtml);
    if (!hls) {
        if (/id="video-unavailable"/.test(apiHtml)) {
            return { success: false, error: 'CumcamsCc: video temporarily unavailable' };
        }
        return { success: false, error: 'CumcamsCc: no HLS source (plugin defect)' };
    }
    return { success: true, url: hls, referer: playUrl, headers: { Referer: playUrl, Origin: ORIGIN } };
}
