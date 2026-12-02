/**
 * XiaoshenkeNet resolver (xiaoshenke.net/video<x>/<hex>). Port of JDownloader's hoster/XiaoshenkeNet.java: the page's
 * `var id` (reversed) and `quality` bitmask (8=1080, 4=720, 2=480, 1=360) build the /vid/<id>/<height> URL.
 */
// JD-SYNC: hoster/XiaoshenkeNet.java:101-144

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec, matchesOfflineSpec } from '../../lib/spec_loader.ts';

const HEIGHTS: [number, string][] = [
    [8, '1080'],
    [4, '720'],
    [2, '480'],
    [1, '360'],
];

export function xiaoshenkeVideoUrl(html: string): string | null {
    const id = /var\s*id\s*=\s*"([^"]*)"/i.exec(html)?.[1];
    const quality = /var\s*quality\s*=\s*parseInt\("(\d+)/i.exec(html)?.[1];
    if (id === undefined || quality === undefined) return null;
    const reversed = [...id].reverse().join('');
    const bits = Number(quality);
    const hit = HEIGHTS.find(([bit]) => (bits & bit) !== 0);
    return hit ? `https://xiaoshenke.net/vid/${reversed}/${hit[1]}` : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'XiaoshenkeNet: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `XiaoshenkeNet: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (matchesOfflineSpec(html, getPluginSpec('hoster', 'XiaoshenkeNet').offlineRegexes)) {
        return { success: false, error: 'XiaoshenkeNet: video deleted' };
    }
    const url = xiaoshenkeVideoUrl(html);
    if (!url) return { success: false, error: 'XiaoshenkeNet: no playable stream found' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
