/**
 * HeavyRCom resolver (heavy-r.com).
 * Port of JDownloader's hoster/HeavyRCom.java:63-95: append /x/ when the link has no
 * slug, retry once on the 404 template, then use the `file:` / <source> URLs.
 */
import { extractVideoFromSpecHtml } from '../../engines/jd_video_spec.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec } from '../../lib/spec_loader.ts';

export function normalizeHeavyRUrl(url: string): string {
    return /\d+$/.test(url) ? `${url}/x/` : url;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const target = normalizeHeavyRUrl(ctx.url);

    let resp = await fetchWithTimeout(target, { jar: ctx.jar, headers, timeoutMs: 15000 });
    let html = resp.ok ? await resp.text() : '';
    if (resp.ok && /404 - Not Found/.test(html)) {
        resp = await fetchWithTimeout(target, { jar: ctx.jar, headers, timeoutMs: 15000 });
        html = resp.ok ? await resp.text() : '';
    }
    if (resp.status === 404 || /Video not found!/.test(html)) {
        return { success: false, error: 'HeavyRCom: video offline or removed' };
    }
    if (!resp.ok) {
        return { success: false, error: `HeavyRCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || target;
    const spec = getPluginSpec('hoster', ctx.entry.id);
    const extracted = extractVideoFromSpecHtml(html, pageUrl, spec);
    if (!extracted) {
        return { success: false, error: 'HeavyRCom: no playable stream found' };
    }

    return {
        success: true,
        url: extracted.url,
        name: extracted.title,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
