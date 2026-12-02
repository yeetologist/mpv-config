/**
 * GxplayerXyz resolver (watch.gxplayer.xyz).
 * Port of JDownloader's hoster/GxplayerXyz.java:139-155: scrape md5/uid/id from the watch
 * page, then request /m3u8/<uid>/<md5>/master.txt?s=1&id=<id>&cache=1.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface GxplayerMedia {
    md5: string;
    uid: string;
    id: string;
}

export function parseGxplayerMedia(html: string): GxplayerMedia | null {
    const md5 = /"md5":"([a-f0-9]{32})/.exec(html)?.[1];
    const uid = /"uid":"(\d+)/.exec(html)?.[1];
    const id = /"id":"(\d+)/.exec(html)?.[1];
    if (!md5 || !uid || !id) return null;
    return { md5, uid, id };
}

export function buildGxplayerHlsPath(media: GxplayerMedia): string {
    return `/m3u8/${media.uid}/${media.md5}/master.txt?s=1&id=${media.id}&cache=1`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'GxplayerXyz: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `GxplayerXyz: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*Video is not found/.test(html)) {
        return { success: false, error: 'GxplayerXyz: video offline or removed' };
    }

    const media = parseGxplayerMedia(html);
    if (!media) {
        return { success: false, error: 'GxplayerXyz: md5/uid/id not found on watch page' };
    }

    const url = new URL(buildGxplayerHlsPath(media), pageUrl).toString();
    return {
        success: true,
        url,
        name: /<title>([^<]+)<\/title>/i.exec(html)?.[1]?.trim(),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
