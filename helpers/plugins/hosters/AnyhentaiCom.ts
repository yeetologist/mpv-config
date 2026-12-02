/**
 * AnyhentaiCom resolver (anyhentai.com CDN). Port of JDownloader's hoster/AnyhentaiCom.java:
 * the link is already a direct .mp4; JD only sends Referer https://javhub.net and checks the response.
 */
// JD-SYNC: hoster/AnyhentaiCom.java:84-133

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const REFERER = 'https://javhub.net';

export function anyhentaiResult(url: string): HosterResult {
    return { success: true, url, referer: REFERER, headers: { Referer: REFERER } };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        method: 'HEAD',
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: REFERER },
        timeoutMs: 15000,
    });
    if (resp.status === 503) {
        return { success: false, error: 'AnyhentaiCom: too many connections, close the video player and retry' };
    }
    if (!resp.ok) return { success: false, error: `AnyhentaiCom: file not found (HTTP ${resp.status})` };
    return anyhentaiResult(ctx.url);
}
