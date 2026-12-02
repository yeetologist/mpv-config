/**
 * YounowCom resolver (younow.com / younowdecrypted.com).
 * Port of JDownloader's hoster/YounowCom.java:60-136: the broadcast page is resolved via
 * cdn2.younow.com's videoPath API; `hls` is the stream, errorCode 247 = private broadcast.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractYounowFid(url: string): string | null {
    return /(\d+)\/?$/.exec(url.trim())?.[1] ?? null;
}

export interface YounowApi {
    url: string | null;
    privateContent: boolean;
    name?: string;
}

/** JD-SYNC: YounowCom.java:69-96 */
export function parseYounowApi(json: string, fid = ''): YounowApi {
    try {
        const parsed = JSON.parse(json) as {
            errorCode?: unknown;
            videoAvailable?: unknown;
            hls?: unknown;
            profileUrlString?: unknown;
            broadcastTitle?: unknown;
        };
        const errorCode = Number(parsed.errorCode ?? 0);
        if (errorCode === 247) return { url: null, privateContent: true };
        if (errorCode > 0 || parsed.videoAvailable !== true) return { url: null, privateContent: false };
        const hls = typeof parsed.hls === 'string' ? parsed.hls : '';
        if (!hls) return { url: null, privateContent: false };
        const profile = typeof parsed.profileUrlString === 'string' ? parsed.profileUrlString : '';
        const title = typeof parsed.broadcastTitle === 'string' ? parsed.broadcastTitle : '';
        const name = profile && title ? `${profile}_${fid} - ${title}.mp4` : undefined;
        return { url: hls, privateContent: false, name };
    } catch {
        return { url: null, privateContent: false };
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractYounowFid(ctx.url);
    if (!fid) return { success: false, error: 'YounowCom: broadcast id not found in URL' };

    const api = `https://cdn2.younow.com/php/api/broadcast/videoPath/broadcastId=${fid}`;
    const resp = await fetchWithTimeout(api, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'YounowCom: broadcast not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `YounowCom: HTTP ${resp.status}` };

    const parsed = parseYounowApi(await resp.text(), fid);
    if (parsed.privateContent) return { success: false, error: 'YounowCom: private broadcast' };
    if (!parsed.url) return { success: false, error: 'YounowCom: broadcast not available' };

    return { success: true, url: parsed.url, name: parsed.name, referer: api, headers: { Referer: api } };
}
