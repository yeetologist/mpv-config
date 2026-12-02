/**
 * PornezNet resolver (pornez.net). Port of JDownloader's hoster/PornezNet.java: the watch page links a
 * `/player/?v=...` page whose HLS variants (`<base>_<height>.m3u8`) are listed; the tallest one wins.
 */
// JD-SYNC: hoster/PornezNet.java:91-93, 129-146

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function pickPornezHls(html: string): string | undefined {
    let best: string | undefined;
    let bestHeight = 0;
    for (const m of html.matchAll(/"(https?:\/\/[^"]+_\d+\.m3u8)"/g)) {
        const height = Number(/(\d+)\.m3u8$/.exec(m[1])?.[1] ?? 0);
        if (height > bestHeight) {
            bestHeight = height;
            best = m[1];
        }
    }
    return best;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'PornezNet: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `PornezNet: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const playerPath = /(\/player\/\?v=[^"]+)/.exec(await page.text())?.[1];
    if (!playerPath) return { success: false, error: 'PornezNet: player link not found' };
    const playerUrl = new URL(unescapeHtml(playerPath), pageUrl).toString();
    const player = await fetchWithTimeout(playerUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl },
        timeoutMs: 15000,
    });
    if (!player.ok) return { success: false, error: `PornezNet: player HTTP ${player.status}` };
    const url = pickPornezHls(await player.text());
    if (!url) return { success: false, error: 'PornezNet: no HLS stream found' };
    const slug = /\/video\w+\/([\w-]+)/.exec(new URL(pageUrl).pathname)?.[1];
    return {
        success: true,
        url,
        name: slug ? slug.replace(/-/g, ' ').trim() : undefined,
        referer: playerUrl,
        headers: { Referer: playerUrl },
    };
}
