/**
 * MissavCom resolver (missav.ws, missav.com, missavtv.com).
 * Port of JDownloader's hoster/MissavCom.java:
 * Extracts video UUID from page HTML or packed JS -> `https://surrit.com/<uuid>/playlist.m3u8`.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { unpackAllPackers } from '../../lib/unpack.ts';

export function extractMissavPlaylistUrl(html: string): string | null {
    const corpus = [html, ...unpackAllPackers(html)].join('\n');
    const hashM =
        /(?:nineyu|sixyik|surrit)\.com[^"'/]*\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i.exec(
            corpus,
        );
    if (hashM) {
        return `https://surrit.com/${hashM[1]}/playlist.m3u8`;
    }
    const directM = /(https?:\/\/surrit\.com\/[a-f0-9-]+\/playlist\.m3u8)/i.exec(corpus);
    return directM ? directM[1] : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'MissavCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MissavCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const origin = new URL(pageUrl).origin;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const hlsUrl = extractMissavPlaylistUrl(html);
    if (hlsUrl) {
        return {
            success: true,
            url: hlsUrl,
            name: title,
            referer: pageUrl,
            headers: { Origin: origin, Referer: pageUrl },
        };
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }

    return { success: false, error: 'MissavCom: playlist UUID not found' };
}
