import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../hls_master.ts';

const MAIN_DOMAIN = 'aki-h.com';

export function extractAkiHVideoId(html: string): string | undefined {
    return /displayvideo\(\d+\s*,\s*(\d+)\)/i.exec(html)?.[1];
}

export function extractAkiHPlaybackUrl(html: string): string | undefined {
    return /"(https:\/\/[^/]+\/playback\/v\/[A-Za-z0-9]+\/?)"/.exec(html)?.[1];
}

export function extractAkiHSignedVUrl(html: string): string | undefined {
    return /"(https?:\/\/[^/]+\/v\/[A-Za-z0-9]+)"/.exec(html)?.[1];
}

export function akiHMasterUrl(vUrl: string): string {
    const rewritten = vUrl.replace('/v', '/file');
    return rewritten.endsWith('/') ? rewritten : `${rewritten}/`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const publicId = /\/(?:watch|videos)\/([A-Za-z0-9]+)/.exec(ctx.url)?.[1];
    if (!publicId) return { success: false, error: 'AkiHCom: unsupported URL' };
    const get = (url: string, accept?: string) =>
        fetchWithTimeout(url, {
            jar: ctx.jar,
            headers: accept
                ? { 'User-Agent': DEFAULT_USER_AGENT, Accept: accept }
                : { 'User-Agent': DEFAULT_USER_AGENT },
            timeoutMs: 15000,
        });

    const page = await get(ctx.url);
    if (page.status === 404 || !page.url.includes(publicId)) {
        return { success: false, error: 'AkiHCom: video not found (HTTP 404)' };
    }
    const pageUrl = page.url || ctx.url;
    const videoId = extractAkiHVideoId(await page.text());
    if (!videoId) return { success: false, error: 'AkiHCom: displayvideo id not found' };

    await get(`https://${MAIN_DOMAIN}/video/${videoId}/`);
    await get(`https://v.${MAIN_DOMAIN}/v/${videoId}`);
    const playbackPage = await get(`https://v.${MAIN_DOMAIN}/f/${publicId}`);
    const playback = extractAkiHPlaybackUrl(await playbackPage.text());
    if (!playback) return { success: false, error: 'AkiHCom: playback URL not found' };

    const signedPage = await get(playback);
    const signedV = extractAkiHSignedVUrl(await signedPage.text());
    if (!signedV) return { success: false, error: 'AkiHCom: stream URL not found' };

    const masterUrl = akiHMasterUrl(signedV);
    const master = await get(masterUrl, '*/*');
    const best = pickBestHlsVariant(parseHlsMaster(await master.text(), master.url || masterUrl));
    if (!best) return { success: false, error: 'AkiHCom: no HLS variants found' };
    return { success: true, url: best.url, referer: pageUrl, headers: { Referer: pageUrl } };
}
