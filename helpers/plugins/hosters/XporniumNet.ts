/**
 * XporniumNet resolver (xpornium.net).
 * Port of JDownloader's hoster/XporniumNet.java:111-131: /watch/<id> is the online check,
 * then /embed/<id> carries `XPSYS('<base64>')` which decodes to the final video URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'https://xpornium.net';

export function extractXporniumFid(url: string): string | null {
    return /\/(?:watch|embed)\/([a-z0-9]+)/i.exec(url)?.[1] ?? null;
}

export function extractXporniumB64(html: string): string | null {
    return /XPSYS\('([^<>"']+)'\)/.exec(html)?.[1] ?? null;
}

/** JD-SYNC: XporniumNet.java:119 Encoding.Base64Decode */
export function decodeXporniumDllink(b64: string): string | null {
    try {
        const url = Buffer.from(b64, 'base64').toString('utf8').trim();
        return /^https?:\/\//i.test(url) ? url : null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractXporniumFid(ctx.url);
    if (!fid) return { success: false, error: 'XporniumNet: video id not found in URL' };

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const watch = await fetchWithTimeout(`${ORIGIN}/watch/${fid}`, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (watch.status === 404) return { success: false, error: 'XporniumNet: video not found (HTTP 404)' };
    if (!watch.ok) return { success: false, error: `XporniumNet: HTTP ${watch.status}` };
    if (/class="error"/.test(await watch.text())) {
        return { success: false, error: 'XporniumNet: video not found' };
    }

    const embedUrl = `${ORIGIN}/embed/${fid}`;
    const embed = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: `${ORIGIN}/watch/${fid}` },
        timeoutMs: 15000,
    });
    if (!embed.ok) return { success: false, error: `XporniumNet: embed HTTP ${embed.status}` };

    const b64 = extractXporniumB64(await embed.text());
    const url = b64 ? decodeXporniumDllink(b64) : null;
    if (!url) return { success: false, error: 'XporniumNet: XPSYS payload not found on embed page' };

    return { success: true, url, name: `${fid}.mp4`, referer: embedUrl, headers: { Referer: embedUrl } };
}
