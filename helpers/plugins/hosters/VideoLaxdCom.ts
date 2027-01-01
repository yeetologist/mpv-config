import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export interface VideoFc2Playlist {
    hq?: string;
    nq?: string;
    lq?: string;
    master?: string;
    sample?: string;
}

export function extractVideoFc2Id(rawUrl: string): string | null {
    return /(?:i=|content\/)([A-Za-z0-9]+)/.exec(rawUrl)?.[1] ?? null;
}

export function extractVideoFc2Token(html: string): string | null {
    return /['"]ae['"]\s*,\s*['"]([a-f0-9]{32})['"]/.exec(html)?.[1] ?? null;
}

export function pickVideoFc2Stream(playlist: VideoFc2Playlist): string | null {
    for (const quality of [playlist.hq, playlist.nq, playlist.lq]) {
        if (quality) return quality;
    }
    return playlist.master || null;
}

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
            const player = schema.read(
                await schema.response(playerResp),
                schema.object({
                    title: schema.optional(schema.text),
                    owner: schema.optional(schema.object({ name: schema.optional(schema.text) })),
                }),
            );
            title = player.title;
            uploader = player.owner?.name;
        } catch {}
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
        const json = schema.read(
            await schema.response(playlistResp),
            schema.object({
                playlist: schema.optional(
                    schema.object({
                        hq: schema.optional(schema.text),
                        nq: schema.optional(schema.text),
                        lq: schema.optional(schema.text),
                        master: schema.optional(schema.text),
                        sample: schema.optional(schema.text),
                    }),
                ),
            }),
        );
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
    } catch {}
    return {
        success: false,
        error: 'VideoLaxdCom: no playable stream found (may require login cookies)',
    };
}
