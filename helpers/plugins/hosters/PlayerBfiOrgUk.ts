/**
 * PlayerBfiOrgUk resolver (player.bfi.org.uk).
 * Port of JDownloader's hoster/PlayerBfiOrgUk.java:69-106: data-video id -> Ooyala player.js ->
 * mobile_player_url -> `var streams` JSON -> ipad_url HLS master.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractBfiVideoId(html: string): string | null {
    return /data-video="([^<>"]*?)"/.exec(html)?.[1] ?? null;
}

export function extractOoyalaMobilePlayerUrl(html: string): string | null {
    return /mobile_player_url="(http[^<>"]*?&device=)"/.exec(html)?.[1] ?? null;
}

export function extractOoyalaStreamsJson(html: string): string | null {
    return /var streams=window\.oo_testEnv\?\[\]:eval\((.*?)"\);/.exec(html)?.[1] ?? null;
}

export function parseOoyalaIpadUrl(streamsRaw: string): string | null {
    const cleaned = streamsRaw.replace(/\\/g, '');
    return /"ipad_url"\s*:\s*"([^"]+)"/.exec(cleaned)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'PlayerBfiOrgUk: film not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `PlayerBfiOrgUk: HTTP ${page.status}` };
    }

    const html = await page.text();
    const videoId = extractBfiVideoId(html);
    if (!videoId) {
        return { success: false, error: 'PlayerBfiOrgUk: paid content - no video id' };
    }

    const playerResp = await fetchWithTimeout(
        `http://player.ooyala.com/player.js?embedCode=${encodeURIComponent(videoId)}`,
        { jar: ctx.jar, headers, timeoutMs: 15000 },
    );
    if (!playerResp.ok) {
        return { success: false, error: `PlayerBfiOrgUk: ooyala player HTTP ${playerResp.status}` };
    }
    const mobileBase = extractOoyalaMobilePlayerUrl(await playerResp.text());
    if (!mobileBase) {
        return { success: false, error: 'PlayerBfiOrgUk: mobile_player_url not found' };
    }

    const mobileUrl = `${mobileBase}unknown`;
    const mobileResp = await fetchWithTimeout(mobileUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: playerResp.url || 'http://player.ooyala.com/' },
        timeoutMs: 15000,
    });
    if (!mobileResp.ok) {
        return { success: false, error: `PlayerBfiOrgUk: mobile player HTTP ${mobileResp.status}` };
    }

    const streamsRaw = extractOoyalaStreamsJson(await mobileResp.text());
    if (!streamsRaw) {
        return { success: false, error: 'PlayerBfiOrgUk: streams JSON not found' };
    }

    const url = parseOoyalaIpadUrl(streamsRaw);
    if (!url) {
        return { success: false, error: 'PlayerBfiOrgUk: ipad_url not found' };
    }

    return {
        success: true,
        url,
        name: /property="og:title" content="Watch ([^<>"]*?)"/.exec(html)?.[1]?.trim(),
        referer: mobileResp.url || mobileUrl,
        headers: { Referer: mobileResp.url || mobileUrl },
    };
}
