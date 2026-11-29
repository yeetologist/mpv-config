/**
 * AkwamCc resolver (9 domains: ak.sv, akwam.*).
 * Port of JDownloader's hoster/AkwamCc.java:
 * 1. Extracts `class="btn-loader"><a href="https://...">`
 * 2. Falls back to AJAX POST returning JSON `direct_link`
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'AkwamCc: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `AkwamCc: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const btnM = /class=["']btn-loader["'][^>]*>\s*<a[^>]+href=["'](https?:\/\/[^"']+)["']/i.exec(html);
    if (btnM) {
        return { success: true, url: unescapeHtml(btnM[1]), name: title, referer: pageUrl };
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }

    // Legacy AJAX POST fallback
    try {
        const ajaxResp = await fetchWithTimeout(pageUrl, {
            method: 'POST',
            jar: ctx.jar,
            headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrl },
            body: '',
            timeoutMs: 12000,
        });
        if (ajaxResp.ok) {
            const json = (await ajaxResp.json()) as { direct_link?: string };
            if (json.direct_link) {
                return { success: true, url: json.direct_link, name: title, referer: pageUrl };
            }
        }
    } catch {
        // ignore
    }

    return { success: false, error: 'AkwamCc: direct download link not found' };
}
