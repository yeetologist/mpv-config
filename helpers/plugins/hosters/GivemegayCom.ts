/**
 * GivemegayCom resolver (givemegay.com).
 * Port of JDownloader's hoster/GivemegayCom.java:56-88: set the vplv/lv gallery cookies,
 * then call ?action=show_download_link&gallery_id=<vid> and read data.download_url.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface GivemegayIds {
    vid: string;
    filename: string;
}

export function extractGivemegayIds(url: string): GivemegayIds | null {
    const m = /givemegay\.com\/(\d+)\/([a-z0-9-]+)\.html/i.exec(url);
    if (!m) return null;
    return { vid: m[1], filename: m[2] };
}

export function givemegayCookieValue(vid: string): string {
    return `${vid}%3Agallery`;
}

export function parseGivemegayDownloadUrl(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { data?: { download_url?: unknown } };
        const url = parsed.data?.download_url;
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) return url;
    } catch {
        // Not JSON.
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const ids = extractGivemegayIds(ctx.url);
    if (!ids) {
        return { success: false, error: 'GivemegayCom: could not parse video id from URL' };
    }

    const galleryCookie = givemegayCookieValue(ids.vid);
    ctx.jar.set('vplv', galleryCookie);
    ctx.jar.set('lv', galleryCookie);

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'GivemegayCom: video not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `GivemegayCom: HTTP ${page.status}` };
    }
    const pageUrl = page.url || ctx.url;
    const html = await page.text();

    const apiUrl = `http://www.givemegay.com/?action=show_download_link&gallery_id=${ids.vid}`;
    const api = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl, 'X-Requested-With': 'XMLHttpRequest' },
        timeoutMs: 15000,
    });
    if (!api.ok) {
        return { success: false, error: `GivemegayCom: download API HTTP ${api.status}` };
    }
    const url = parseGivemegayDownloadUrl(await api.text());
    if (!url) {
        return { success: false, error: 'GivemegayCom: data.download_url missing from API response' };
    }

    const title = /id="video_title" style="[^<>"]+"><h4>([^<>"]*?)<\/h4>/i.exec(html)?.[1]?.trim();
    return {
        success: true,
        url,
        name: title ?? ids.filename.replace(/-/g, ' '),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
