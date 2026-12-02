/**
 * VscoCo resolver (vsco.co).
 * Port of JDownloader's hoster/VscoCo.java:162-233: the VscoCoDecrypter only emits direct
 * media URLs (cdn mp4 or m3u8) and the hoster downloads that URL as-is; login is not
 * required for downloading (JD comment 2024-02-22), so there is no page to parse.
 */
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const MEDIA_RE = /\.(?:mp4|m3u8|webm)(?:[?#]|$)/i;

export function isVscoMediaUrl(url: string): boolean {
    return /^https?:\/\//i.test(url) && MEDIA_RE.test(url);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (!isVscoMediaUrl(ctx.url)) {
        return { success: false, error: 'VscoCo: direct media URL expected (provided by the vsco crawler)' };
    }
    return { success: true, url: ctx.url, referer: 'https://vsco.co/', headers: { Referer: 'https://vsco.co/' } };
}
