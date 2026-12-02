/**
 * BysejikuarCom resolver (17 domains: filemoon.*, byse*, f51rm.com, etc.).
 * Port of JDownloader's hoster/BysejikuarCom.java:
 * 1. Tries embed/packed-JS HLS extraction first (instant, zero countdown)
 * 2. Falls back to Byse `/api/videos/<fid>/downloads` JSON API (respecting <=15s wait cap & failing fast on captcha)
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: hoster/BysejikuarCom.java:123-125 - API host is fixed (not the link host). */
export const BYSE_API_BASE = 'https://bysejikuar.com/api';

export function extractByseFid(rawUrl: string): string | null {
    return /\/(?:dl|d|e|download)\/([A-Za-z0-9]{8,20})/.exec(rawUrl)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fidM = extractByseFid(ctx.url);
    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: `${origin}/`,
    };

    // 1. Try embed page first for direct HLS/packed JS
    const pageResp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (pageResp.ok) {
        const html = await pageResp.text();
        const cands = extractMediaCandidates(html, pageResp.url || ctx.url);
        if (cands.length > 0) {
            return {
                success: true,
                url: cands[0].url,
                name: extractPageTitle(html),
                referer: pageResp.url || ctx.url,
            };
        }
    }

    if (!fidM) {
        return { success: false, error: 'BysejikuarCom: unable to extract file ID' };
    }

    // 2. Byse downloads API
    const fid = fidM;
    const apiBase = BYSE_API_BASE;
    const dlResp = await fetchWithTimeout(`${apiBase}/videos/${fid}/downloads`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 12000,
    });
    if (dlResp.status === 404) {
        return { success: false, error: 'BysejikuarCom: video not found (HTTP 404)' };
    }
    if (!dlResp.ok) {
        return { success: false, error: `BysejikuarCom: API HTTP ${dlResp.status}` };
    }

    const dldata = (await dlResp.json()) as {
        options?: Array<{ quality?: string; size_bytes?: number }>;
        countdown_seconds?: number;
        recaptcha_required?: boolean;
    };
    if (!dldata.options || dldata.options.length === 0) {
        return { success: false, error: 'BysejikuarCom: no download options available' };
    }
    if (dldata.recaptcha_required) {
        return { success: false, error: 'BysejikuarCom: reCAPTCHA required', captcha_required: true };
    }

    const waitSec = dldata.countdown_seconds ?? 0;
    if (waitSec > 15) {
        return { success: false, error: `BysejikuarCom: countdown ${waitSec}s exceeds 15s cap` };
    }

    const bestOpt = [...dldata.options].sort((a, b) => (b.size_bytes ?? 0) - (a.size_bytes ?? 0))[0];
    const cdResp = await fetchWithTimeout(`${apiBase}/videos/${fid}/downloads/countdown`, {
        method: 'POST',
        jar: ctx.jar,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
        timeoutMs: 12000,
    });
    const cdJson = (await cdResp.json()) as { countdown_token?: string };
    if (!cdJson.countdown_token) {
        return { success: false, error: 'BysejikuarCom: countdown_token missing' };
    }

    if (waitSec > 0) await Bun.sleep(waitSec * 1000);

    const authResp = await fetchWithTimeout(`${apiBase}/videos/${fid}/downloads/authorize`, {
        method: 'POST',
        jar: ctx.jar,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ countdown_token: cdJson.countdown_token, quality: bestOpt?.quality }),
        timeoutMs: 12000,
    });
    const authJson = (await authResp.json()) as { token?: string };
    if (!authJson.token) {
        return { success: false, error: 'BysejikuarCom: stream authorization failed' };
    }

    return {
        success: true,
        url: `${apiBase}/videos/stream/${authJson.token}`,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
