/**
 * OncamMe resolver (oncam.me). Port of JDownloader's hoster/OncamMe.java: the page's `var f = [...]` array
 * (id, file_id, server, hash, expire, file) becomes the /filev.php URL; /embed/<id> is mapped to /<id>/.
 */
// JD-SYNC: hoster/OncamMe.java:124-142, 169-172

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function oncamFileUrl(html: string): string | undefined {
    const raw = /var f = \[([^\]]+)\]/.exec(html)?.[1];
    if (!raw) return undefined;
    const p = raw
        .replace(/'/g, '')
        .split(',')
        .map((s) => s.trim());
    if (p.length < 6) return undefined;
    return `/filev.php?id=${p[0]}&file_id=${p[1]}&server=${p[2]}&hash=${p[3]}&expire=${p[4]}&file=${p[5]}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const m = /oncam\.me\/(embed\/)?(\d+)/i.exec(ctx.url);
    if (!m) return { success: false, error: 'OncamMe: unrecognised URL' };
    const pageUrl = m[1] ? `https://${new URL(ctx.url).hostname}/${m[2]}/` : ctx.url;
    const resp = await fetchWithTimeout(pageUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'OncamMe: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `OncamMe: HTTP ${resp.status}` };
    const html = await resp.text();
    const path = oncamFileUrl(html);
    if (!path) {
        if (/>\s*This video is private/i.test(html)) {
            return { success: false, error: 'OncamMe: private video, account required', auth_required: true };
        }
        return { success: false, error: 'OncamMe: no file link on page' };
    }
    const referer = resp.url || pageUrl;
    const title = /<h1 class="content-title"[^>]*>([^<]+)<\/h1>/i.exec(html)?.[1];
    const headers: Record<string, string> = { Referer: referer };
    if (ctx.jar.size > 0) headers.Cookie = ctx.jar.toHeader();
    return {
        success: true,
        url: new URL(path, referer).toString(),
        name: title ? unescapeHtml(title).trim() : undefined,
        referer,
        headers,
    };
}
