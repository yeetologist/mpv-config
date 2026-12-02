/**
 * JizzbunkerCom resolver (jizzbunker.com/<id>/<slug>.html).
 * Port of JDownloader's hoster/JizzbunkerCom.java:
 * 1. Best non-HLS entry of the inline `sources` list (Java lines 93-130).
 * 2. Else <source src type video/mp4|flv>, og:video, then sources.push({type:'video/mp4',src}) (Java lines 131-137).
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { absoluteUrl, firstSpecUrl, jsSourceEntries, pickBestJdSource } from '../jd_sources.ts';

const STATIC_PATTERNS = [
    /<source src="(https?:\/\/[^<>"]*?)" type=(?:"|')video\/(?:mp4|flv)(?:"|')/,
    /property="og:video" content="(http[^<>"]*?)"/,
    /sources\.push\(\{type:'video\/mp4',src:'(http[^<>"']+)/,
];

export function pickJizzbunkerSource(html: string, pageUrl: string): string | undefined {
    const list = /sources[\t\n\r ]*?:[\t\n\r ]*?(\[.*?\])/.exec(html)?.[1];
    const best = list ? pickBestJdSource(jsSourceEntries(list, 'file')) : undefined;
    if (best) return absoluteUrl(best, pageUrl);
    for (const re of STATIC_PATTERNS) {
        const url = firstSpecUrl(html, re, pageUrl);
        if (url) return url;
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    const pageUrl = page.url || ctx.url;
    const fid = /\/(?:[a-z]{2}\/)?(\d+)\/[a-z0-9-]+\.html/i.exec(ctx.url)?.[1];
    if (page.status === 404 || !fid || !pageUrl.includes(fid)) {
        return { success: false, error: 'JizzbunkerCom: video not found' };
    }
    if (!page.ok) return { success: false, error: `JizzbunkerCom: HTTP ${page.status}` };
    const html = await page.text();
    const url = pickJizzbunkerSource(html, pageUrl);
    if (!url) return { success: false, error: 'JizzbunkerCom: no playable stream found' };
    return { success: true, url, name: extractPageTitle(html), referer: pageUrl, headers: { Referer: pageUrl } };
}
