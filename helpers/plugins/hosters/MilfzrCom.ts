/**
 * MilfzrCom resolver (milfzr.com/<slug>/ and /?p=<id>).
 * Port of JDownloader's hoster/MilfzrCom.java:
 * 1. Best non-HLS entry of the inline `sources` list; labels are Np or "full" (Java lines 130-176).
 * 2. Else 'file'/'video', <source src type video/mp4|flv>, og:video (Java lines 177-185).
 * 3. Links on the //videos-up host are rewritten to milfzr.com (Java lines 208-212).
 */
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { absoluteUrl, firstSpecUrl, jsSourceEntries, pickBestJdSource } from '../jd_sources.ts';

const STATIC_PATTERNS = [
    /'(?:file|video)'\s*:\s*'(http[^<>"]*?)'/,
    /<source src="(https?:\/\/[^<>"]*?)" type=(?:"|')video\/(?:mp4|flv)(?:"|')/,
    /property="og:video" content="(http[^<>"]*?)"/,
];

export function pickMilfzrSource(html: string, pageUrl: string): string | undefined {
    const list = /sources(?:")?\s*?:\s*?(\[.*?\])/.exec(html)?.[1];
    const best = list ? pickBestJdSource(jsSourceEntries(list, 'file'), true) : undefined;
    let url = best ? absoluteUrl(best, pageUrl) : undefined;
    for (const re of STATIC_PATTERNS) {
        url ??= firstSpecUrl(html, re, pageUrl);
    }
    return url?.replace('//videos-up', '//milfzr.com/videos-up');
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (page.status === 403 || page.status === 404) {
        return { success: false, error: `MilfzrCom: video not found (HTTP ${page.status})` };
    }
    if (!page.ok) return { success: false, error: `MilfzrCom: HTTP ${page.status}` };
    if (!(page.headers.get('content-type') ?? '').includes('html')) {
        return { success: false, error: 'MilfzrCom: video not found (not an HTML page)' };
    }
    const pageUrl = page.url || ctx.url;
    const html = await page.text();
    const url = pickMilfzrSource(html, pageUrl);
    if (!url) return { success: false, error: 'MilfzrCom: no playable stream found' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
