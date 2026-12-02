/**
 * BadJoJoCom resolver (badjojo.com). Port of JDownloader's hoster/BadJoJoCom.java: the page regex yields a path
 * relative to media.badjojo.com, so the CDN host must be prefixed (a spec regex cannot add it).
 */
// JD-SYNC: hoster/BadJoJoCom.java:91-98

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const MEDIA_PREFIX = 'http://media.badjojo.com/';
const PATH_RES = [
    /addVariable\("content_video", "(files\/.*?)"\)/,
    /"(files\/videos\/videos[A-Z0-9]+\/[a-z0-9]+\.flv)"/,
];

export function extractBadJoJoMediaUrl(html: string): string | undefined {
    for (const re of PATH_RES) {
        const m = re.exec(html);
        if (m) return MEDIA_PREFIX + m[1];
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'BadJoJoCom: video not found (HTTP 404)' };
    const html = await resp.text();
    if (html.includes('images/unavailablevideo.jpg"')) return { success: false, error: 'BadJoJoCom: video offline' };
    const url = extractBadJoJoMediaUrl(html);
    if (!url) return { success: false, error: 'BadJoJoCom: content_video not found' };
    const title = /<title>(.*?)- badjojo\.com<\/title>/i.exec(html)?.[1] ?? /<h1>(.*?)<\/h1>/i.exec(html)?.[1];
    const pageUrl = resp.url || ctx.url;
    return {
        success: true,
        url,
        name: title ? `${unescapeHtml(title).trim()}.flv` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
