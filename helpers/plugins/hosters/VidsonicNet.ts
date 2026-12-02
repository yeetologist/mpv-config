/**
 * VidsonicNet resolver (vidsonic.net).
 * Port of JDownloader's hoster/VidsonicNet.java:112-163: the /e/<id> page carries
 * `const _0x1 = '<hex>'`; strip "|", hex-decode and reverse the result to get the
 * HLS master playlist URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'https://vidsonic.net';

export function extractVidsonicFid(url: string): string | null {
    return /\/(?:d|e)\/([a-z0-9]{12})/i.exec(url)?.[1] ?? null;
}

export function extractVidsonicEncoded(html: string): string | null {
    return /const _0x1\s*=\s*'([^']+)'/.exec(html)?.[1] ?? null;
}

/** JD-SYNC: VidsonicNet.java:153-164 decodeVideoUrl */
export function decodeVidsonicUrl(encoded: string): string | null {
    const hex = encoded.replace(/\|/g, '');
    if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
    let ascii = '';
    for (let i = 0; i < hex.length; i += 2) {
        ascii += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16));
    }
    const url = Array.from(ascii).reverse().join('');
    return /^https?:\/\//i.test(url) ? url : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVidsonicFid(ctx.url);
    if (!fid) return { success: false, error: 'VidsonicNet: video id not found in URL' };

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(`${ORIGIN}/d/${fid}`, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'VidsonicNet: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `VidsonicNet: HTTP ${page.status}` };
    const title = /class="video-title"[^>]*>([^<]+)</.exec(await page.text())?.[1]?.trim();

    const embedUrl = `${ORIGIN}/e/${fid}`;
    const embed = await fetchWithTimeout(embedUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (embed.status === 404) return { success: false, error: 'VidsonicNet: video not found (HTTP 404)' };
    if (!embed.ok) return { success: false, error: `VidsonicNet: HTTP ${embed.status}` };

    const encoded = extractVidsonicEncoded(await embed.text());
    const url = encoded ? decodeVidsonicUrl(encoded) : null;
    if (!url) return { success: false, error: 'VidsonicNet: encoded video URL not found on embed page' };

    return { success: true, url, name: title, referer: embedUrl, headers: { Referer: embedUrl } };
}
