/**
 * GooglePhotos resolver (photos.google.com).
 * Port of JDownloader's hoster/GooglePhotos.java:90-160:
 * 1. `video.googleusercontent.com/<id>` -> playable stream (`=m22?c=WEB`)
 * 2. `video-downloads.googleusercontent.com/...`
 * 3. percent-encoded mp4 URL (`u003dhttps%3A%2F%2F...mp4`) from inline JSON
 * 4. photo fallback `lh3.googleusercontent.com/...=dv`
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractGooglePhotosVideoUrl(html: string): string | null {
    const corpus = html
        .replace(/\\u002F/gi, '/')
        .replace(/\\u003D/gi, '=')
        .replace(/\\u0026/gi, '&');

    const videoDlM = /(https:\/\/video-downloads\.googleusercontent\.com\/[^"'\\\s]+)/i.exec(corpus);
    if (videoDlM) return videoDlM[1];

    const videoM = /(https?:\/\/video\.googleusercontent\.com\/[A-Za-z0-9_-]+)/i.exec(corpus);
    if (videoM) return `${videoM[1]}=m22?c=WEB`;

    const encodedM = /u003d(https%3A%2F%2F.*?mp4)[^",]*?(?:hd720|medium|small)/i.exec(html);
    if (encodedM) {
        try {
            return decodeURIComponent(encodedM[1]);
        } catch {
            return null;
        }
    }
    return null;
}

export function extractGooglePhotosImageUrl(html: string): string | null {
    const lhM = /(https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_-]{30,})/.exec(html);
    return lhM ? `${lhM[1]}=dv` : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'GooglePhotos: item not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `GooglePhotos: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const title = extractPageTitle(html);
    const url = extractGooglePhotosVideoUrl(html) ?? extractGooglePhotosImageUrl(html);
    if (!url) {
        return { success: false, error: 'GooglePhotos: no playable video stream found' };
    }

    return {
        success: true,
        url: unescapeHtml(url),
        name: title,
        referer: ctx.url,
        headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: ctx.url } : { Referer: ctx.url },
    };
}
