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
