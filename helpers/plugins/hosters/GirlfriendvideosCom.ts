/**
 * GirlfriendvideosCom resolver (girlfriendvideos.com). Port of JDownloader's hoster/GirlfriendvideosCom.java:
 * an old-style page (file=x/.../<id>.flv) gets its URL rebuilt from the members/ path under /videos/; otherwise the
 * first /videos/<x>/<slug>/<id>.mp4 link on the page is used.
 */
// JD-SYNC: hoster/GirlfriendvideosCom.java:85-108, 134-142

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const HOST = 'girlfriendvideos.com';
const FLV_RE = /file=[a-z]\/[a-z0-9\-_]+\/\d+\.flv"/;
const MP4_RE = /"(\/videos\/[a-z0-9]\/[a-z0-9\-_]+\/\d+\.mp4)/;

export function findGirlfriendvideosUrl(html: string, pageUrl: string, requestUrl: string): string | undefined {
    if (FLV_RE.test(html)) {
        const path = /members\/([a-z0-9]\/[a-z0-9\-_]+\/\d+)/.exec(requestUrl)?.[1];
        return path ? `http://${HOST}/videos/${path}.flv` : undefined;
    }
    const rel = MP4_RE.exec(html)?.[1];
    if (!rel) return undefined;
    try {
        return new URL(unescapeHtml(rel), pageUrl).toString();
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'GirlfriendvideosCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `GirlfriendvideosCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (html.includes('This video has been removed') || !pageUrl.includes('/members/')) {
        return { success: false, error: 'GirlfriendvideosCom: video offline or removed' };
    }
    const url = findGirlfriendvideosUrl(html, pageUrl, ctx.url);
    if (!url) return { success: false, error: 'GirlfriendvideosCom: no playable stream found' };

    const name = /"name"\s*:\s*"([^"]+)"/.exec(html)?.[1];
    const ext = url.endsWith('.flv') ? '.flv' : '.mp4';
    return {
        success: true,
        url,
        name: name ? `${unescapeHtml(name).trim()}${ext}` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
