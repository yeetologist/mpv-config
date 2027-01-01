import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const MP4_RE = /"(http[^<>"]*?)" type=("|')video\/mp4("|')/;

export function gotpornCanonicalUrl(url: string): string | undefined {
    const vid = /(\d+)\/?$/.exec(url)?.[1];
    return vid ? `http://www.gotporn.com/video/video-${vid}` : undefined;
}

export function findGotpornMp4(html: string): string | undefined {
    const raw = MP4_RE.exec(html)?.[1];
    return raw ? unescapeHtml(raw) : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const canonical = gotpornCanonicalUrl(ctx.url);
    if (!canonical) return { success: false, error: 'GotpornCom: unsupported URL' };
    const resp = await fetchWithTimeout(canonical, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'GotpornCom: video not found (HTTP 404)' };
    const pageUrl = resp.url || canonical;
    const html = await resp.text();
    if (!html.includes('video-player-wrap') || !pageUrl.includes('/video/')) {
        return { success: false, error: 'GotpornCom: video offline or redirected' };
    }
    const url = findGotpornMp4(html);
    if (!url) return { success: false, error: 'GotpornCom: no playable stream found (full video may need account)' };

    const title = /<meta itemprop="name" content="([^<>"]*?)">/.exec(html)?.[1];
    return compact({
        success: true,
        url,
        name: title ? `${unescapeHtml(title).trim()}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
