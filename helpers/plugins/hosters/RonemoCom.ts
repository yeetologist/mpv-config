/**
 * RonemoCom resolver (ronemo.com, ronemo.net).
 * Port of JDownloader's hoster/RonemoCom.java:95-143: load-video-info API -> `link` (HLS master).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractRonemoFid(url: string): string | null {
    return /\/video\/([A-Za-z0-9\-_]+)/.exec(url)?.[1] ?? null;
}

export function parseRonemoLink(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { link?: unknown };
        return typeof parsed.link === 'string' && parsed.link ? parsed.link : null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractRonemoFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'RonemoCom: video id not found in URL' };
    }

    const host = new URL(ctx.url).hostname;
    const api = `https://${host}/api/video/load-video-info?idVideo=${encodeURIComponent(fid)}`;
    const resp = await fetchWithTimeout(api, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'RonemoCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `RonemoCom: HTTP ${resp.status}` };
    }

    const url = parseRonemoLink(await resp.text());
    if (!url) {
        return { success: false, error: 'RonemoCom: link missing from API response' };
    }

    return { success: true, url, name: `${fid}.mp4`, referer: ctx.url, headers: { Referer: ctx.url } };
}
