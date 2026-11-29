/**
 * FilesFm resolver (files.fm).
 * Port of JDownloader's hoster/FilesFm.java:
 * Extracts direct download/stream URL from `/f/<id>` or `/u/<id>` page.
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
    if (resp.status === 404) {
        return { success: false, error: 'FilesFm: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `FilesFm: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const dlM = /href=["'](https?:\/\/[^"']*files\.fm\/down\.php\?[^"']+)["']/i.exec(html);
    if (dlM) {
        return { success: true, url: unescapeHtml(dlM[1]), name: title, referer: pageUrl };
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }

    const idM = /\/(?:f|u)\/([a-z0-9]+)/i.exec(pageUrl);
    if (idM) {
        return {
            success: true,
            url: `https://files.fm/down.php?i=${idM[1]}`,
            name: title || idM[1],
            referer: pageUrl,
        };
    }

    return { success: false, error: 'FilesFm: unable to extract download URL' };
}
