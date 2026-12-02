/**
 * MotherLessCom resolver (motherless.com, motherless.xxx).
 * Port of JDownloader's hoster/MotherLessCom.java:
 * Extracts `__fileurl = 'https://...'` or HTML5 <video><source> URL.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/**
 * JD-SYNC: hoster/MotherLessCom.java:515-532 - try `addVariable('file', ...mp4)`, then
 * `motherlessmedia.com/...-720p.mp4`, then `__fileurl`, then JSON `file`.
 */
export function parseMotherlessHtml(html: string): string | null {
    const addVarM = /addVariable\(\s*'file'\s*,\s*'(https?:\/\/[^']*?\.(?:flv|mp4))'/i.exec(html);
    if (addVarM) return addVarM[1];
    const hdM = /(https?:\/\/[^/]+\.motherlessmedia\.com\/[^<>"]*?-720p\.(?:flv|mp4))"/i.exec(html);
    if (hdM) return hdM[1];
    const mediaM = /(https?:\/\/[^/]+\.motherlessmedia\.com\/[^<>"]*?\.(?:flv|mp4))"/i.exec(html);
    if (mediaM) return mediaM[1];
    const fileurlM = /__fileurl\s*=\s*['"](https?:\/\/[^"'<>]+)['"]/i.exec(html);
    if (fileurlM) return fileurlM[1];
    const jsonM = /"file"\s*:\s*"(https?:\/\/[^"]+)"/i.exec(html);
    return jsonM ? jsonM[1] : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'MotherLessCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MotherLessCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const fileUrl = parseMotherlessHtml(html);
    if (fileUrl) {
        return {
            success: true,
            url: fileUrl,
            name: title,
            referer: pageUrl,
            headers: { Referer: pageUrl },
        };
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }
    return { success: false, error: 'MotherLessCom: __fileurl not found' };
}
