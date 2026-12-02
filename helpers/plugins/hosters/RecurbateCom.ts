/**
 * RecurbateCom resolver (recu.me and the former recurbate.* domains). Port of JDownloader's hoster/RecurbateCom.java,
 * anonymous path: the `/video/<id>/play` page carries either an official download link or a one-time token. The token
 * is exchanged at `/api/video/<id>?token=...` for the progressive MP4 (preferred) or the HLS master.
 */
// JD-SYNC: hoster/RecurbateCom.java:83-104, 157-169, 260-322, 374-379, 549

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** Dead domains are rewritten to the plugin's main domain (JD: getDeadDomains + getContentURL). */
const DEAD_DOMAINS = new Set(['recurbate.com', 'recurbate.xyz', 'recurbate.cc', 'recurbate.me']);
const MAIN_DOMAIN = 'recu.me';
const VIDEO_ID_RE = /(?:play\.php\?video=|(?:[\w-]+\/)?video\/)(\d+)/i;
const TOKEN_MS = 7 * 24 * 60 * 60 * 1000;

export function recurbateVideoId(url: string): string | undefined {
    return VIDEO_ID_RE.exec(url)?.[1];
}

export function recurbateDownloadPath(html: string): string | undefined {
    return /(\/video\/\d+\/download\/?)/.exec(html)?.[1];
}

export function recurbateToken(html: string): string | undefined {
    const raw =
        /data-token\s*=\s*"([^"]+)"\s*data-video-id/.exec(html)?.[1] ??
        /data-video-id="\d+"\s*data-token\s*=\s*"([^"]+)"/.exec(html)?.[1];
    return raw ? unescapeHtml(raw) : undefined;
}

/** Progressive MP4 first, HLS master second (JD prefers progressive). */
export function recurbateStreamUrl(apiBody: string): string | undefined {
    return (
        /<source\s*src\s*=\s*"(https?:\/\/[^"]+)"[^>]*type="video\/mp4"\s*\/>/i.exec(apiBody)?.[1] ??
        /<source\s*src\s*=\s*"(https?:\/\/[^"]+)"[^>]*type="application\/x-mpegURL"/i.exec(apiBody)?.[1]
    );
}

function recurbateName(html: string, id: string): string {
    const date = /show (?:recorded at|on) (\d{4}-\d{2}-\d{2})/.exec(html)?.[1];
    const performer =
        /class="performer"[^<]*href="\/performer\/([^"]+)"/.exec(html)?.[1] ??
        /href="\/performer\/([^/"]+)\/similar"[^>]*>\s*See all similar recordings/.exec(html)?.[1];
    return `${[date, performer ? unescapeHtml(performer).trim() : undefined, id].filter(Boolean).join('_')}.mp4`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = recurbateVideoId(ctx.url);
    if (!id) return { success: false, error: 'RecurbateCom: unrecognised URL' };
    const given = new URL(ctx.url).hostname.toLowerCase();
    const host = DEAD_DOMAINS.has(given) ? MAIN_DOMAIN : given;
    const contentUrl = `https://${host}/video/${id}/play`;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };

    const page = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'RecurbateCom: video not found (HTTP 404)' };
    const pageUrl = page.url || contentUrl;
    const html = await page.text();
    if (/RecuSec Access Forbidden\s*<|Hey dude, you want to break my site/i.test(html)) {
        return { success: false, error: 'RecurbateCom: IP blocked (rate limit), retry later' };
    }

    const name = recurbateName(html, id);
    const official = recurbateDownloadPath(html);
    if (official) {
        return {
            success: true,
            url: new URL(official, pageUrl).toString(),
            name,
            referer: pageUrl,
            headers: { Referer: pageUrl },
        };
    }

    const token = recurbateToken(html);
    if (!token) return { success: false, error: 'RecurbateCom: no stream token on page' };
    const expires = Date.now() + TOKEN_MS;
    // JD does not URL-encode the token: it can carry further parameters.
    const api = await fetchWithTimeout(`https://${host}/api/video/${id}?token=${token}`, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: '*/*',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: contentUrl,
            Cookie: `im18=true; im18_ets=${expires}; im18_its=${expires}`,
        },
        timeoutMs: 15000,
    });
    const body = await api.text();
    const stream = recurbateStreamUrl(body);
    if (!stream) {
        if (/shall_signin|shall_subscribe/i.test(body)) {
            return { success: false, error: 'RecurbateCom: daily download limit reached' };
        }
        return { success: false, error: 'RecurbateCom: no playable stream found' };
    }
    return { success: true, url: stream, name, referer: contentUrl, headers: { Referer: contentUrl } };
}
