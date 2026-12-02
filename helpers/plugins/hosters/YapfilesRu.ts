/**
 * YapfilesRu resolver (yapfiles.ru / yapfiles.com).
 * Port of JDownloader's hoster/YapfilesRu.java:112-155: the show page is fetched with
 * ?hq=1&adlt=1, an optional `token=` is read from it, and the final URL is always
 * /files<id>/<hash>.<ext>?hq=1&token=<token>.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractYapfilesLinkpart(url: string): string | null {
    return /\/(?:show|files)(\/\d+\/[a-f0-9]{32}\.(?:mp4|flv))/i.exec(url)?.[1] ?? null;
}

/** JD-SYNC: YapfilesRu.java:130-135 */
export function extractYapfilesToken(html: string): string | null {
    return /\btoken=([^"&<>'\s]+)/.exec(html)?.[1] ?? null;
}

/** JD-SYNC: YapfilesRu.java:136 */
export function buildYapfilesDllink(linkpart: string, token: string | null): string {
    return `/files${linkpart}?hq=1${token ? `&token=${token}` : ''}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const linkpart = extractYapfilesLinkpart(ctx.url);
    if (!linkpart) return { success: false, error: 'YapfilesRu: file id not found in URL' };

    let host = 'www.yapfiles.ru';
    try {
        host = new URL(ctx.url).host;
    } catch {
        // keep default
    }

    const showUrl = `https://${host}/show${linkpart}.html?hq=1&adlt=1`;
    const page = await fetchWithTimeout(showUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (page.status === 404) return { success: false, error: 'YapfilesRu: file not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `YapfilesRu: HTTP ${page.status}` };

    const pageUrl = page.url || showUrl;
    const html = await page.text();
    if (/\/404\.gif"/.test(html)) return { success: false, error: 'YapfilesRu: file not found' };

    const dllink = buildYapfilesDllink(linkpart, extractYapfilesToken(html));
    const url = new URL(dllink, pageUrl).toString();
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
