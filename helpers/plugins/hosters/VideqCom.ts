/**
 * VideqCom resolver (8 domains: videq.com, etc.).
 * Port of JDownloader's hoster/VideqCom.java:
 * Follows `'videq_iframe', 'https://...'` -> extracts `var playerPath = '...'` or direct video source.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'VideqCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `VideqCom: HTTP ${resp.status}` };
    }

    let pageUrl = resp.url || ctx.url;
    let html = await resp.text();
    const title = extractPageTitle(html);

    const iframeM = /'videq_iframe',\s*'(https?:\/\/[^']+)'/i.exec(html);
    if (iframeM) {
        const iResp = await fetchWithTimeout(iframeM[1], {
            jar: ctx.jar,
            headers: { ...headers, Referer: pageUrl },
            timeoutMs: 12000,
        });
        if (iResp.ok) {
            pageUrl = iResp.url || iframeM[1];
            html = await iResp.text();
        }
    }

    const playerPathM = /var\s+playerPath\s*=\s*['"]([^'"]+)['"]/.exec(html);
    if (playerPathM) {
        const streamUrl = new URL(playerPathM[1], pageUrl).toString();
        return { success: true, url: streamUrl, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
    }
    return { success: false, error: 'VideqCom: playerPath/media URL not found' };
}
