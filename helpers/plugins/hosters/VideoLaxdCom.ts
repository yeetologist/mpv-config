/**
 * VideoLaxdCom resolver (`video.laxd.com`, LAXD white-label of FC2 Video).
 * Port of JDownloader's hoster/VideoLaxdCom.java + hoster/VideoFCTwoCore.java:136-242:
 * 1. GET content page, extract 32-hex API token from `'ae' , '<token>'` (FC2:154)
 * 2. GET `/api/v3/videoplayer/<fid>?<token>=1&tk=&fs=0` with `X-LAXD-Video-Access-Token` (FC2:158-165)
 * 3. GET `/api/v3/videoplaylist/<fid>?sh=1&fs=0`; pick hq -> nq -> lq -> HLS master (FC2:173-190)
 */
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface VideoFc2Playlist {
    hq?: string;
    nq?: string;
    lq?: string;
    master?: string;
    sample?: string;
}

/** JD-SYNC: hoster/VideoFCTwoCore.java:110 - fid from `/a/content/<id>` or `i=<id>`. */
export function extractVideoFc2Id(rawUrl: string): string | null {
    return /(?:i=|content\/)([A-Za-z0-9]+)/.exec(rawUrl)?.[1] ?? null;
}

/** JD-SYNC: hoster/VideoFCTwoCore.java:154 - `'ae' , '<32 hex>'`. */
export function extractVideoFc2Token(html: string): string | null {
    return /['"]ae['"]\s*,\s*['"]([a-f0-9]{32})['"]/.exec(html)?.[1] ?? null;
}

/** JD-SYNC: hoster/VideoFCTwoCore.java:176-192 - HTTP hq/nq/lq first, then HLS master. */
export function pickVideoFc2Stream(playlist: VideoFc2Playlist): string | null {
    for (const quality of [playlist.hq, playlist.nq, playlist.lq]) {
        if (quality) return quality;
    }
    return playlist.master || null;
}

/** JD-SYNC: hoster/VideoFCTwoCore.java:199-215 - uploader_title, sanitized, `.mp4`. */
export function buildVideoFc2Name(title: string | undefined, uploader: string | undefined): string | null {
    if (!title) return null;
    const combined = uploader ? `${uploader}_${title}` : title;
    return `${unescapeHtml(combined)
        .replace(/\p{Z}/gu, ' ')
        .trim()
        .replace(/[:,,\s]/g, '_')}.mp4`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVideoFc2Id(ctx.url);
    if (!fid) {
        return { success: false, error: 'VideoLaxdCom: invalid LAXD video URL' };
    }
    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: `${origin}/`,
    };

    const pageResp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (pageResp.status === 404) {
        return { success: false, error: 'VideoLaxdCom: video not found (HTTP 404)' };
    }
    if (pageResp.status === 403) {
        return { success: false, error: 'VideoLaxdCom: login required (HTTP 403)', auth_required: true };
    }
    const html = pageResp.ok ? await pageResp.text() : '';
    if (/\/err\.php/i.test(pageResp.url || '') || /\(Removed\) \*+/.test(html)) {
        return { success: false, error: 'VideoLaxdCom: video removed' };
    }
    const token = extractVideoFc2Token(html);
    if (!token) {
        return { success: false, error: 'VideoLaxdCom: API access token not found' };
    }

    const apiHeaders: Record<string, string> = {
        ...headers,
        'X-LAXD-Video-Access-Token': token,
        'X-Requested-With': 'XMLHttpRequest',
    };
    const playerResp = await fetchWithTimeout(`${origin}/api/v3/videoplayer/${fid}?${token}=1&tk=&fs=0`, {
        jar: ctx.jar,
        headers: apiHeaders,
        timeoutMs: 12000,
    });
    if (playerResp.status === 404) {
        return { success: false, error: 'VideoLaxdCom: video not found (API 404)' };
    }
    let title: string | undefined;
    let uploader: string | undefined;
    if (playerResp.ok) {
        try {
            const player = (await playerResp.json()) as { title?: string; owner?: { name?: string } };
            title = player.title;
            uploader = player.owner?.name;
        } catch {
            // API returned non-JSON; playlist call may still work.
        }
    }

    const playlistResp = await fetchWithTimeout(`${origin}/api/v3/videoplaylist/${fid}?sh=1&fs=0`, {
        jar: ctx.jar,
        headers: apiHeaders,
        timeoutMs: 12000,
    });
    if (!playlistResp.ok) {
        return { success: false, error: `VideoLaxdCom: playlist API HTTP ${playlistResp.status}` };
    }
    try {
        const json = (await playlistResp.json()) as { playlist?: VideoFc2Playlist };
        const stream = json.playlist ? pickVideoFc2Stream(json.playlist) : null;
        if (stream) {
            return {
                success: true,
                url: new URL(stream, origin).toString(),
                name: buildVideoFc2Name(title, uploader) ?? `${fid}.mp4`,
                referer: ctx.url,
                headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: ctx.url } : { Referer: ctx.url },
            };
        }
    } catch {
        // invalid JSON
    }
    return {
        success: false,
        error: 'VideoLaxdCom: no playable stream found (may require login cookies)',
    };
}
