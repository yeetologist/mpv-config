/**
 * BadoinkvrCom resolver (badoinkvr.com, kinkvr.com, babevr.com, vrcosplayx.com, 18vr.com, povr.com).
 * Port of JDownloader's hoster/BadoinkvrCom.java website path (no account): when the page links a trailer
 * (<id>/trailer/) the last <source type="video/mp4"> of the trailer page wins, otherwise the first .mp4 link of the page.
 */
// JD-SYNC: hoster/BadoinkvrCom.java:133-142, 208-233, 259-264

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseBadoinkIds(url: string): { videoId: string; slug: string } | undefined {
    const m = /\/(?:members\/)?[\w-]+\/([a-z0-9_-]+)-(\d+)\/?/i.exec(new URL(url).pathname);
    return m ? { slug: m[1], videoId: m[2] } : undefined;
}

export function extractBadoinkTrailerUrl(html: string): string | undefined {
    const urls = [...html.matchAll(/<source[^<]*src="(https?:\/\/[^"]+)"[^<]*type="video\/mp4"/gi)].map((m) => m[1]);
    return urls.length > 0 ? urls[urls.length - 1] : undefined;
}

export function extractBadoinkDirectMp4(html: string): string | undefined {
    const text = html.replace(/\\\//g, '/');
    for (const m of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
        if (/\.mp4$/i.test(m[0])) return m[0];
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const ids = parseBadoinkIds(ctx.url);
    if (!ids) return { success: false, error: 'BadoinkvrCom: unsupported URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'BadoinkvrCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `BadoinkvrCom: HTTP ${resp.status}` };

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    let dllink: string | undefined;
    if (html.includes(`${ids.videoId}/trailer/`)) {
        const trailer = await fetchWithTimeout(`${pageUrl.replace(/\/?$/, '/')}trailer/`, {
            jar: ctx.jar,
            headers,
            timeoutMs: 15000,
        });
        dllink = extractBadoinkTrailerUrl(await trailer.text());
    } else {
        dllink = extractBadoinkDirectMp4(html);
    }
    if (!dllink) {
        return {
            success: false,
            error: 'BadoinkvrCom: full video requires account (add cookies or premium login)',
            auth_required: true,
        };
    }
    const slug = unescapeHtml(ids.slug).replace(/_/g, ' ').trim();
    return {
        success: true,
        url: dllink,
        name: `${ids.videoId}_${slug}.mp4`,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
