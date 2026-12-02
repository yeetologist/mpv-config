/**
 * FreeViewMoviesCom resolver (freeviewmovies.com). Port of JDownloader's hoster/FreeViewMoviesCom.java: an
 * /embed/<id> page only links the real /videos/<id>/<slug> page, which holds the mp4 (<source> tag, else JSON-LD
 * contentUrl). The /videos/ path needs no hop, so it is handled the same way.
 */
// JD-SYNC: hoster/FreeViewMoviesCom.java:131-193

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_PATH_RE = /^\/embed\/\d+\/?$/;
const VIDEO_LINK_RE = /(?:https?:\/\/[^/]+)?\/videos?\/(\d+)\/[a-z0-9-]+/;
const MEDIA_RES = [
    /<source src="(https?:\/\/[^"]+freeviewmovies[^"]+)"[^>]*type="video\/mp4/,
    /"contentUrl"\s*:\s*"(https?:\/\/[^"]+)/,
];
const OFFLINE_RE = />\s*404 Error Page/;

export function findFreeViewVideoLink(embedHtml: string, fid: string): string | undefined {
    const link = VIDEO_LINK_RE.exec(embedHtml)?.[0];
    return link?.includes(fid) ? link : undefined;
}

export function findFreeViewMediaUrl(html: string): string | undefined {
    for (const re of MEDIA_RES) {
        const raw = re.exec(html)?.[1];
        if (raw) return unescapeHtml(raw);
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const pathname = new URL(ctx.url).pathname;
    const fid = /\/(?:videos?\/|embed\/)(\d+)/.exec(pathname)?.[1];
    if (!fid) return { success: false, error: 'FreeViewMoviesCom: unsupported URL' };

    let resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    let pageUrl = resp.url || ctx.url;
    let html = await resp.text();
    if (resp.status === 404 || OFFLINE_RE.test(html)) {
        return { success: false, error: 'FreeViewMoviesCom: video not found or offline' };
    }
    if (EMBED_PATH_RE.test(new URL(pageUrl).pathname)) {
        const link = findFreeViewVideoLink(html, fid);
        if (!link) return { success: false, error: 'FreeViewMoviesCom: video page not found in embed' };
        resp = await fetchWithTimeout(new URL(link, pageUrl).toString(), { jar: ctx.jar, headers, timeoutMs: 15000 });
        pageUrl = resp.url || pageUrl;
        html = await resp.text();
        if (resp.status === 404 || OFFLINE_RE.test(html)) {
            return { success: false, error: 'FreeViewMoviesCom: video not found or offline' };
        }
    }

    const url = findFreeViewMediaUrl(html);
    if (!url) {
        if (html.includes('class="sponsor"') && />\s*VISIT OFFICIAL SITE/.test(html)) {
            return { success: false, error: 'FreeViewMoviesCom: full video requires account', auth_required: true };
        }
        return { success: false, error: 'FreeViewMoviesCom: no playable stream found' };
    }
    const slug = /\/videos?\/\d+\/([a-z0-9-]+)/.exec(new URL(pageUrl).pathname)?.[1];
    return {
        success: true,
        url,
        name: slug ? `${slug.replace(/-/g, ' ').trim()}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
