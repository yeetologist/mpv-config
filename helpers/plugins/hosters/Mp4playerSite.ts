/**
 * Mp4playerSite resolver (mp4player.site, streamembed.com).
 * Port of JDownloader's hoster/Mp4playerSite.java:113-135: read the HLS base
 * `https?://host/m3u8/<id>/<key>` from the page and load `<base>/master.txt?s=1&cache=1`.
 */

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { decodeHexEscapes, decodeUnicodeEscapes } from '../../lib/unpack.ts';

export function extractMp4playerHlsMaster(html: string): string | null {
    const corpus = decodeUnicodeEscapes(decodeHexEscapes(html)).replace(/\\\//g, '/');
    return /(https?:\/\/[^/]+\/m3u8\/\d+\/[^/]+)/.exec(corpus)?.[1] ?? null;
}

export function buildMp4playerMasterUrl(hlsMaster: string): string {
    return `${hlsMaster}/master.txt?s=1&cache=1`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'Mp4playerSite: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `Mp4playerSite: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*Video is not found/i.test(html)) {
        return { success: false, error: 'Mp4playerSite: video offline or removed' };
    }

    const hlsMaster = extractMp4playerHlsMaster(html);
    if (!hlsMaster) {
        return { success: false, error: 'Mp4playerSite: HLS base not found on watch page' };
    }

    return {
        success: true,
        url: buildMp4playerMasterUrl(hlsMaster),
        name: /name="og:title" content="([^"]+)"/i.exec(html)?.[1]?.trim(),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
