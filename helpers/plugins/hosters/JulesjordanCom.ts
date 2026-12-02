/**
 * JulesjordanCom resolver (julesjordan.com, manuelferrara.com, girlgirl.com, etc.).
 * Port of JDownloader's hoster/JulesjordanCom.java, anonymous trailer path:
 * 1. Trailer pages (/trial|members/.../<slug>.html) are read from the free /trial/ URL: the widest
 *    `movie["..."]["..."] = {...}` entry's `path` (Java lines 128-149), else <source data-bitrate="trailer">.
 * 2. Any other URL (dl<N> downloads, zips, photos) needs a members login and falls through to the generic extractor.
 */
import { resolveGenericMedia } from '../../engines/generic_media.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { absoluteUrl, firstSpecUrl } from '../jd_sources.ts';

const TRAILER_RE = /.+\/(?:trial|members)\/.+\.html$/i;

/** JD getURLFree: the same path on the trial section of the same site (without www.). */
export function julesTrialUrl(url: string): string | undefined {
    const m = /^https?:\/\/([^/]+)\/[^/]+\/(.+)$/i.exec(url);
    return m ? `https://www.${m[1].replace(/^www\./i, '')}/trial/${m[2]}` : undefined;
}

export function pickJulesTrailer(html: string, pageUrl: string): string | undefined {
    let best: string | undefined;
    let bestWidth = 0;
    for (const m of html.matchAll(/movie\["[^"]+"\]\["[^"]+"\] = (\{.*?\})/g)) {
        let entry: Record<string, unknown>;
        try {
            entry = JSON.parse(m[1]);
        } catch {
            continue;
        }
        const width = Number(entry.movie_width ?? 0);
        const path = typeof entry.path === 'string' ? entry.path : '';
        if (width > bestWidth && path) {
            bestWidth = width;
            best = path;
        }
    }
    if (best) return absoluteUrl(best, pageUrl);
    return firstSpecUrl(html, /<source data-bitrate="trailer"[^>]*src="(http[^"]+)/, pageUrl);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const free = TRAILER_RE.test(ctx.url) ? julesTrialUrl(ctx.url) : undefined;
    if (free) {
        const resp = await fetchWithTimeout(free, { jar: ctx.jar, timeoutMs: 15000 });
        if (resp.ok) {
            const pageUrl = resp.url || free;
            const url = pickJulesTrailer(await resp.text(), pageUrl);
            if (url) return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
        }
    }
    const res = await resolveGenericMedia(ctx, { allowPlaywright: false });
    if (res.success) return res;
    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'JulesjordanCom: account cookies required (add to cookies.txt)',
            auth_required: true,
        };
    }
    return res;
}
