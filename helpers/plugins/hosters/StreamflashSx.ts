/**
 * StreamflashSx resolver (streamflash.sx, turbostream.tv).
 * Port of JDownloader's hoster/StreamflashSx.java:168-252: the playable free
 * stream is `/stream.php?id=<videoId>&type=video`, where the numeric videoId
 * comes from `const videoId = <id>` on the watch page.
 * JD-SYNC: hoster/StreamflashSx.java:132-166,202-252
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractStreamflashFid(url: string): string | null {
    const watch = /\/watch\.php\?(?:id|v)=([a-zA-Z0-9]+)/i.exec(url)?.[1];
    if (watch) return watch;
    return /\/download_page\.php\?video_id=([a-zA-Z0-9]+)/i.exec(url)?.[1] ?? null;
}

export function parseStreamflashVideoId(html: string): string | null {
    return /const\s*videoId\s*=\s*(\d+)/.exec(html)?.[1] ?? null;
}

export function buildStreamflashStreamUrl(origin: string, videoId: string): string {
    return `${origin}/stream.php?id=${videoId}&type=video`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractStreamflashFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'StreamflashSx: video id not found in URL' };
    }

    const origin = new URL(ctx.url).origin;
    const watchUrl = `${origin}/watch.php?v=${fid}`;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(watchUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'StreamflashSx: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `StreamflashSx: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || watchUrl;
    const html = await resp.text();
    if (/>\s*This video was deleted/.test(html) || />\s*This video is no longer available/.test(html)) {
        return { success: false, error: 'StreamflashSx: video offline or removed' };
    }

    const videoId = parseStreamflashVideoId(html);
    if (!videoId) {
        return { success: false, error: 'StreamflashSx: const videoId not found on watch page' };
    }

    return {
        success: true,
        url: buildStreamflashStreamUrl(origin, videoId),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
