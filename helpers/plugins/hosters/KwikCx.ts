/**
 * KwikCx resolver (kwik.cx, kwik.si).
 * Port of JDownloader's hoster/KwikCx.java:
 * Extracts `_token` (plain or unpacked JS) and POSTs `/d/<fid>` -> 302 Location direct MP4.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { unpackAllPackers } from '../../lib/unpack.ts';

/* JD-SYNC: hoster/KwikCx.java:108 - `/e/` embeds are fetched as `/f/`. */
export function kwikPageUrl(rawUrl: string): string {
    return rawUrl.replace('/e/', '/f/');
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fidM = /\/(?:f|e|d)\/([A-Za-z0-9]+)/.exec(ctx.url);
    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `${origin}/` };

    const resp = await fetchWithTimeout(kwikPageUrl(ctx.url), { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'KwikCx: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `KwikCx: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    // 1. Direct packed HLS/MP4 on embed (/e/) pages
    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
    }

    // 2. Download token POST (/f/ -> POST /d/<fid>)
    const corpus = [html, ...unpackAllPackers(html)].join('\n');
    const tokenM = /name=["']_token["']\s*value=["']([^"']+)["']/i.exec(corpus);
    if (tokenM && fidM) {
        const postUrl = `${origin}/d/${fidM[1]}`;
        const postResp = await fetchWithTimeout(postUrl, {
            method: 'POST',
            jar: ctx.jar,
            redirect: 'manual',
            headers: {
                ...headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: pageUrl,
            },
            body: new URLSearchParams({ _token: tokenM[1] }).toString(),
            timeoutMs: 15000,
        });
        const loc = postResp.headers.get('location');
        if (loc && postResp.status >= 300 && postResp.status < 400) {
            return {
                success: true,
                url: new URL(loc, postUrl).toString(),
                name: title,
                referer: pageUrl,
                headers: { Referer: pageUrl },
            };
        }
    }

    return { success: false, error: 'KwikCx: stream URL or download token not found' };
}
