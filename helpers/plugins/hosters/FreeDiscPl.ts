/**
 * FreeDiscPl resolver (freedisc.pl).
 * Port of JDownloader's hoster/FreeDiscPl.java:542-651: free stream downloads fetch
 * /embed/{video|audio}/<fid> and scrape `data-video-url` (or a stream.<host> URL).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractFreeDiscFid(url: string): string | null {
    return /,f-(\d+)/.exec(url)?.[1] ?? /\/embed\/(?:audio|video)\/(\d+)/.exec(url)?.[1] ?? null;
}

/** JD generates the embed URL from the file id, keeping audio vs video type. */
export function buildFreeDiscEmbedUrl(url: string, fid: string): string {
    const kind = /\/embed\/audio\//.test(url) ? 'audio' : 'video';
    return `https://freedisc.pl/embed/${kind}/${fid}`;
}

export function parseFreeDiscStreamUrl(html: string): string | null {
    const direct = /data-video-url="(https?:\/\/[^<>"]*?)"/.exec(html)?.[1];
    if (direct) return direct;
    return /(https?:\/\/stream\.[^/]+\/(?:audio|video)\/\d+\/[^/"\s]+)/.exec(html)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractFreeDiscFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'FreeDiscPl: could not extract file id from URL' };
    }

    const embedUrl = buildFreeDiscEmbedUrl(ctx.url, fid);
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Referer: 'https://freedisc.pl/' };
    const resp = await fetchWithTimeout(embedUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404 || resp.status === 410) {
        return { success: false, error: 'FreeDiscPl: video offline or removed' };
    }
    if (!resp.ok) {
        return { success: false, error: `FreeDiscPl: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    if (/Przez roboty internetowe nasze serwery się gotują|g-recaptcha/i.test(html)) {
        return { success: false, error: 'FreeDiscPl: captcha challenge required', captcha_required: true };
    }

    const url = parseFreeDiscStreamUrl(html);
    if (!url) {
        return { success: false, error: 'FreeDiscPl: stream URL not found on embed page' };
    }

    const pageUrl = resp.url || embedUrl;
    return {
        success: true,
        url,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
