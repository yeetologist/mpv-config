/**
 * HogTv resolver (hog.tv and hog.mobi, /video/<id>_<slug>).
 * Port of JDownloader's hoster/HogTv.java:
 * 1. Best non-HLS entry of the inline `sources` list (Java lines 122-164).
 * 2. Else the first static pattern: file/video, file/url, source tag, og:video, og:video:url (Java lines 166-179).
 * 3. Else POST /api/video-info with videoId and take `downloadUrl` (Java lines 185-190).
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { absoluteUrl, firstSpecUrl, jsSourceEntries, pickBestJdSource } from '../jd_sources.ts';

const STATIC_PATTERNS = [
    /'(?:file|video)'[\t\n\r ]*?:[\t\n\r ]*?'(http[^<>"]*?)'/,
    /(?:file|url):[\t\n\r ]*?(?:"|')(http[^<>"]*?)(?:"|')/,
    /<source src=(?:"|')(https?:\/\/[^<>"']*?)(?:"|')[^>]*?type=(?:"|')(?:video\/)?(?:mp4|flv)(?:"|')/,
    /property="og:video" content="(http[^<>"]*?)"/,
    /property="og:video:url" content="([^"]+)/,
];

export function pickHogTvStaticUrl(html: string, pageUrl: string): string | undefined {
    const list = /sources(?:")?\s*?:\s*?(\[.*?\])/.exec(html)?.[1];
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
    if (page.status === 404) return { success: false, error: 'HogTv: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `HogTv: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const html = await page.text();

    let url = pickHogTvStaticUrl(html, pageUrl);
    if (!url) {
        const fid = /\/video\/(\d+)_/.exec(ctx.url)?.[1];
        if (fid) {
            const api = await fetchWithTimeout(new URL('/api/video-info', pageUrl).toString(), {
                jar: ctx.jar,
                method: 'POST',
                body: `videoId=${fid}`,
                headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded' },
                timeoutMs: 15000,
            });
            const data: unknown = api.ok ? await api.json().catch(() => null) : null;
            const raw =
                typeof data === 'object' && data !== null ? (data as { downloadUrl?: unknown }).downloadUrl : '';
            if (typeof raw === 'string' && raw) url = absoluteUrl(raw, pageUrl);
        }
    }
    if (!url) return { success: false, error: 'HogTv: no playable stream found' };
    return { success: true, url, name: extractPageTitle(html), referer: pageUrl, headers: { Referer: pageUrl } };
}
