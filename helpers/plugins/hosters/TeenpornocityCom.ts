/**
 * TeenpornocityCom resolver (teenpornocity.com/video/<id>/). Port of JDownloader's hoster/TeenpornocityCom.java: the
 * playable link is the page's `/video/<id>/stream` path, where <id> comes from the URL being resolved, so a static
 * spec regex cannot express it.
 */
// JD-SYNC: hoster/TeenpornocityCom.java:99-141

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function teenpornocityFid(url: string): string | undefined {
    return /\/video\/([a-f0-9]+)\//.exec(url)?.[1];
}

export function teenpornocityStreamUrl(html: string, pageUrl: string, fid: string): string | undefined {
    const path = new RegExp(`(/video/${fid}/stream)`).exec(html)?.[1];
    return path ? new URL(path, pageUrl).toString() : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = teenpornocityFid(ctx.url);
    if (!fid) return { success: false, error: 'TeenpornocityCom: unrecognised URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'TeenpornocityCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `TeenpornocityCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const url = teenpornocityStreamUrl(html, pageUrl, fid);
    if (!url) return { success: false, error: 'TeenpornocityCom: stream link not found' };
    const title = /property="og:title" content="([^"]+)"/.exec(html)?.[1];
    return {
        success: true,
        url,
        name: title ? `${unescapeHtml(title).trim()}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
