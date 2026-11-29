/**
 * GooglePhotos resolver (photos.google.com).
 * Port of JDownloader's hoster/GooglePhotos.java:
 * Extracts lh3.googleusercontent.com `=dv` / `=m37` / `=m22` video stream URL from shared page.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `GooglePhotos: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const title = extractPageTitle(html);

    // Look for video stream URL (`video-downloads.googleusercontent.com` or `lh3.googleusercontent.com/...`)
    const videoDlM = /(https:\/\/video-downloads\.googleusercontent\.com\/[^"'\\\s]+)/i.exec(html);
    if (videoDlM) {
        return {
            success: true,
            url: videoDlM[1].replace(/\\u003d/g, '=').replace(/\\u0026/g, '&'),
            name: title,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
        };
    }

    const lhM = /(https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_-]{30,})/.exec(html);
    if (lhM) {
        return {
            success: true,
            url: `${lhM[1]}=dv`,
            name: title,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
        };
    }

    return { success: false, error: 'GooglePhotos: no playable video stream found' };
}
