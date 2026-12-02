/**
 * PscpTv resolver (pscp.tv).
 * Port of JDownloader's hoster/PscpTv.java:66-111: accessVideoPublic API -> broadcast.replay_url
 * (HLS master).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractPscpFid(url: string): string | null {
    return /\/w\/([^/?#]+)/.exec(url)?.[1] ?? null;
}

export function parsePscpReplayUrl(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { broadcast?: { replay_url?: unknown } };
        const url = parsed.broadcast?.replay_url;
        return typeof url === 'string' && url ? url : null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractPscpFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'PscpTv: broadcast id not found in URL' };
    }

    const api = `https://proxsee.pscp.tv/api/v2/accessVideoPublic?replay_redirect=false&broadcast_id=${encodeURIComponent(fid)}`;
    const resp = await fetchWithTimeout(api, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 400 || resp.status === 404) {
        return { success: false, error: `PscpTv: video not found (HTTP ${resp.status})` };
    }
    if (!resp.ok) {
        return { success: false, error: `PscpTv: HTTP ${resp.status}` };
    }

    const url = parsePscpReplayUrl(await resp.text());
    if (!url) {
        return { success: false, error: 'PscpTv: replay_url missing from API response' };
    }

    return {
        success: true,
        url,
        name: `${fid}.mp4`,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
