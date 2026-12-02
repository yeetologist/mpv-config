/**
 * AnimeoutCom resolver (animeout.xyz / animeout.com).
 * Port of JDownloader's hoster/AnimeoutCom.java: the series page links to a
 * `public.php` continue page which carries the final `var url = "..."`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseAnimeoutContinueUrl(html: string): string | null {
    return /(https?:\/\/ddl\.animeout\.(?:xyz|com)\/public\.php[^<>"]+)/i.exec(html)?.[1] ?? null;
}

export function parseAnimeoutMediaUrl(html: string): string | null {
    return /var url\s*=\s*"(http[^<>"]+)"/i.exec(html)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'AnimeoutCom: video not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `AnimeoutCom: HTTP ${page.status}` };
    }

    const pageUrl = page.url || ctx.url;
    const html = await page.text();
    const continueUrl = parseAnimeoutContinueUrl(html);
    if (!continueUrl) {
        return { success: false, error: 'AnimeoutCom: public.php continue link not found' };
    }

    const cont = await fetchWithTimeout(continueUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl },
        timeoutMs: 15000,
    });
    if (!cont.ok) {
        return { success: false, error: `AnimeoutCom: continue page HTTP ${cont.status}` };
    }
    const contHtml = await cont.text();
    const media = parseAnimeoutMediaUrl(contHtml);
    if (!media) {
        return { success: false, error: 'AnimeoutCom: var url not found on continue page' };
    }
    return {
        success: true,
        url: media,
        referer: cont.url || continueUrl,
        headers: { Referer: cont.url || continueUrl },
    };
}
