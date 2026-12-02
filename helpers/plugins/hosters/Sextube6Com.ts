/**
 * Sextube6Com resolver (sextube-6.com). Port of JDownloader's hoster/Sextube6Com.java: the video page embeds
 * `/flplayer.php?id=N`; that player page holds a double-base64 `atob("...")` blob listing HLS variants by
 * `title="<h>p"`. The tallest variant is returned.
 */
// JD-SYNC: hoster/Sextube6Com.java:119-166

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function sextubeBestHls(html: string): string | undefined {
    const blob = /atob\("([^"]+)/.exec(html)?.[1];
    if (!blob) return undefined;
    const listing = Buffer.from(Buffer.from(blob, 'base64').toString('utf8'), 'base64').toString('utf8');
    let best: { url: string; height: number } | undefined;
    for (const m of listing.matchAll(/title="(\d+)p"[^>]*src="(https?:\/\/[^"]+)"/g)) {
        const height = Number(m[1]);
        if (!best || height > best.height) best = { url: m[2], height };
    }
    return best?.url;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'Sextube6Com: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `Sextube6Com: HTTP ${resp.status}` };
    let playerUrl = resp.url || ctx.url;
    let html = await resp.text();
    const embed = /\/flplayer\.php\?id=\d+/.exec(html)?.[0];
    if (embed && !playerUrl.includes(embed)) {
        playerUrl = new URL(embed, playerUrl).toString();
        const player = await fetchWithTimeout(playerUrl, {
            jar: ctx.jar,
            headers: { ...headers, Referer: ctx.url },
            timeoutMs: 15000,
        });
        if (!player.ok) return { success: false, error: `Sextube6Com: player HTTP ${player.status}` };
        html = await player.text();
    }
    const url = sextubeBestHls(html);
    if (!url) return { success: false, error: 'Sextube6Com: no HLS variant found' };
    const title = /<title>([^<]+)<\/title>/
        .exec(html)?.[1]
        ?.replace(/SexTube6?$/i, '')
        .trim();
    return {
        success: true,
        url,
        name: title ? `${title}.mp4` : undefined,
        referer: playerUrl,
        headers: { Referer: playerUrl },
    };
}
