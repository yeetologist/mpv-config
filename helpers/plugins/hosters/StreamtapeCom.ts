/**
 * StreamtapeCom resolver (18 domains: streamtape.*, strtape.*, tapecontent.*).
 * Port of JDownloader's hoster/StreamtapeCom.java:
 * Extracts `id=...&expires=...&ip=...&token=...` and applies the JS `getElementById` token correction.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseStreamtapeHtml(html: string): string | null {
    const rawM = /(id=[^"'&]*&expires=\d+&ip=[^"'&]*&token=[^"'&<]*?)['"<]/.exec(html);
    if (!rawM) return null;
    let queryStr = unescapeHtml(rawM[1]);

    // Apply JD's token correction from `document.getElementById(...)...&token=...`
    const correctedM = /document\.getElementById[^<]*&token=([A-Z0-9_-]+)/i.exec(html);
    if (correctedM) {
        const params = new URLSearchParams(queryStr);
        params.set('token', correctedM[1]);
        params.set('stream', '1');
        queryStr = params.toString();
    } else if (!queryStr.includes('stream=1')) {
        queryStr += '&stream=1';
    }
    return `https://streamtape.com/get_video?${queryStr}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const idM = /\/(?:v|e)\/([A-Za-z0-9_-]+)/.exec(ctx.url);
    const origin = new URL(ctx.url).origin;
    const targetUrl = idM ? `${origin}/e/${idM[1]}` : ctx.url;

    const resp = await fetchWithTimeout(targetUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: `${origin}/` },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'StreamtapeCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `StreamtapeCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || targetUrl;
    const html = await resp.text();
    if (/Video not found/i.test(html)) {
        return { success: false, error: 'StreamtapeCom: video not found' };
    }

    const dllink = parseStreamtapeHtml(html);
    if (!dllink) {
        return { success: false, error: 'StreamtapeCom: get_video token not found' };
    }

    const title = extractPageTitle(html)?.replace(/\s*-\s*Streamtape\s*$/i, '');
    return {
        success: true,
        url: dllink,
        name: title,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
