/**
 * VideqCom resolver (8 domains: videq.com, etc.).
 * Port of JDownloader's hoster/VideqCom.java:110-214:
 * 1. Normalize `/e/<id>` to `/d/<id>`, read `'videq_iframe', 'https://...'` + `'length', '<hex>'`
 * 2. GET the iframe URL with `sec-fetch-dest: iframe`, read `baseURL` + `playerPath`
 * 3. GET `baseURL + playerPath`: `dplayer` embeds a doodstream iframe, `vplayer` exposes
 *    `"l", "https://..."` or `objectKey: "..."` (served from `img.video-src.com`)
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: hoster/VideqCom.java:117 - content pages are always fetched as `/d/`. */
export function videqContentUrl(rawUrl: string): string {
    return rawUrl.replace('/e/', '/d/');
}

/** JD-SYNC: hoster/VideqCom.java:146-151 - fuid plus iframe URL built from both JS parts. */
export interface VideqBootstrap {
    fuid: string | null;
    iframeUrl: string | null;
}

export function parseVideqBootstrap(html: string): VideqBootstrap {
    const fuid = /var\s+id\s*=\s*'([a-z0-9]{12})';/.exec(html)?.[1] ?? null;
    const part1 = /'videq_iframe',\s*'(https:\/\/[^']+)'/.exec(html)?.[1];
    const part2 = /'length',\s*'([a-f0-9]+)'/.exec(html)?.[1];
    return { fuid, iframeUrl: part1 && part2 ? `${part1}${part2}` : null };
}

/** JD-SYNC: hoster/VideqCom.java:165-167 - embed player base URL and path. */
export interface VideqEmbed {
    baseUrl: string | null;
    playerPath: string | null;
}

export function parseVideqEmbed(html: string): VideqEmbed {
    return {
        baseUrl: /var\s+baseURL\s*=\s*"(https:\/\/[^"]+)"/.exec(html)?.[1] ?? null,
        playerPath: /var\s+playerPath\s*=\s*'([^']+)';/.exec(html)?.[1] ?? null,
    };
}

/** JD-SYNC: hoster/VideqCom.java:201-208 - `"l","<url>"` or `objectKey` on img.video-src.com. */
export function extractVideqPlayerStream(html: string): string | null {
    const direct = /"l"\s*,\s*"(https?:\/\/[^"]+)"/.exec(html)?.[1];
    if (direct) return direct;
    const key = /objectKey:\s*"([^"]+)/.exec(html)?.[1];
    if (key) return `https://img.video-src.com/${key}`;
    return null;
}

/** JD-SYNC: hoster/VideqCom.java:180 - dplayer embeds a doodstream iframe. */
export function extractVideqDoodstreamIframe(html: string): string | null {
    return /<iframe[^>]*src="(https:\/\/[^"]+)"/.exec(html)?.[1] ?? null;
}

function normalizePlayerPath(baseUrl: string, playerPath: string): string {
    try {
        return new URL(playerPath, baseUrl).toString();
    } catch {
        return `${baseUrl}${playerPath}`;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const contentUrl = videqContentUrl(ctx.url);
    const resp = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'VideqCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `VideqCom: HTTP ${resp.status}` };
    }

    let pageUrl = resp.url || contentUrl;
    let html = unescapeHtml(await resp.text());
    const title = extractPageTitle(html);

    const bootstrap = parseVideqBootstrap(html);
    if (!bootstrap.iframeUrl) {
        return { success: false, error: 'VideqCom: iframe URL not found' };
    }

    // JD:162 - without this header the iframe request returns 403.
    const iframeResp = await fetchWithTimeout(bootstrap.iframeUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl, 'sec-fetch-dest': 'iframe' },
        timeoutMs: 12000,
    });
    if (!iframeResp.ok) {
        return { success: false, error: `VideqCom: iframe HTTP ${iframeResp.status}` };
    }
    pageUrl = iframeResp.url || bootstrap.iframeUrl;
    html = unescapeHtml(await iframeResp.text());

    const embed = parseVideqEmbed(html);
    if (!embed.baseUrl || !embed.playerPath) {
        return { success: false, error: 'VideqCom: player config (baseURL/playerPath) not found' };
    }
    const playerUrl = normalizePlayerPath(embed.baseUrl, embed.playerPath);

    const playerResp = await fetchWithTimeout(playerUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl },
        timeoutMs: 12000,
    });
    if (!playerResp.ok) {
        return { success: false, error: `VideqCom: player HTTP ${playerResp.status}` };
    }
    const playerUrlFinal = playerResp.url || playerUrl;
    const playerHtml = unescapeHtml(await playerResp.text());

    if (/dplayer/i.test(embed.playerPath)) {
        const embedUrl = extractVideqDoodstreamIframe(playerHtml);
        if (!embedUrl) {
            return { success: false, error: 'VideqCom: doodstream embed iframe not found' };
        }
        return {
            success: true,
            url: embedUrl,
            name: title,
            referer: playerUrlFinal,
            headers: { Referer: playerUrlFinal },
            handoff_ytdl: true,
        };
    }

    const stream = extractVideqPlayerStream(playerHtml);
    if (!stream) {
        return { success: false, error: 'VideqCom: player stream URL not found' };
    }
    return {
        success: true,
        url: stream,
        name: title,
        referer: playerUrlFinal,
        headers: { Referer: playerUrlFinal },
    };
}
