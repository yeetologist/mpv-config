/**
 * OtakuAttitudeNet resolver (otaku-attitude.net).
 * Port of JDownloader's hoster/OtakuAttitudeNet.java:100-123: the launch URL itself is the
 * downloadable MP4; JD only adds a Referer, so return the link unchanged with that header.
 */
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractOtakuAttitudeFid(url: string): string | null {
    const m = /launch-download-1-(\d+)-ddl-(\d+)\.html/.exec(url);
    return m ? `${m[1]}_${m[2]}` : null;
}

export function buildOtakuAttitudeDirect(url: string): { url: string; referer: string; name: string } {
    const origin = new URL(url).origin;
    const fid = extractOtakuAttitudeFid(url);
    return { url, referer: `${origin}/`, name: fid ? `${fid}.mp4` : 'video.mp4' };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const direct = buildOtakuAttitudeDirect(ctx.url);
    return {
        success: true,
        url: direct.url,
        name: direct.name,
        referer: direct.referer,
        headers: { Referer: direct.referer },
    };
}
