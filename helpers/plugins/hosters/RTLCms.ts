/**
 * RTLCms resolver (7 domains: rtl.de, vip.de, sport.de, kochbar.de, etc.).
 * Port of JDownloader's hoster/RTLCms.java:
 * Extracts stream URL from `data-player-layer-cfg`, `var videoinfo`, or HTML5/HLS sources.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `RTLCms: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const cfgM = /data-player-layer-cfg='([^']+)'/i.exec(html);
    if (cfgM) {
        try {
            const cfg = JSON.parse(unescapeHtml(cfgM[1])) as { videoinfo?: { hls?: string; mp4?: string } };
            const u = cfg.videoinfo?.hls || cfg.videoinfo?.mp4;
            if (u) return { success: true, url: u, name: title, referer: pageUrl };
        } catch {
            // fall through
        }
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }
    return { success: false, error: 'RTLCms: no playable stream found' };
}
