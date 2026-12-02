/**
 * KernelVideoSharingComV2 engine (~90 adult/video tube hosters).
 * Faithful port of JDownloader's hoster/KernelVideoSharingComV2.java:
 * - Parses kt_player `flashvars` (`video_url`, `video_alt_url*`, `license_code`)
 * - Decrypts `function/0/https://...` URLs via `decryptKvsUrl`
 * - Selects highest available video quality and resolves `/get_file/` redirects
 * - Per-plugin getDllink overrides arrive as spec `regexes`, tried before flashvars (JD subclass override)
 * - Dead domains are fetched from the main domain (getWorkingDomain); embed URLs are resolved to their real page
 *   (findRealVideoURLOnEmbedPage) before the flashvars are read
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginCatalogEntry, PluginContext, PluginSpec } from '../lib/plugin_types.ts';
import { getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { decryptKvsUrl } from '../lib/unpack.ts';
import {
    extractEmbedIframes,
    extractMediaCandidates,
    extractPageTitle,
    hasCaptchaChallenge,
    looksOffline,
} from './generic_media.ts';

export interface KvsExtracted {
    url: string;
    quality: number;
    title?: string;
}

function parseQualityText(raw: string): number {
    const s = raw.trim().toUpperCase();
    const numM = /^(\d+)/.exec(s);
    if (numM) return Number.parseInt(numM[1], 10);
    if (s === '4K') return 2160;
    if (s === '2K') return 1440;
    if (s === 'FHD' || s === 'HD') return 1080;
    if (s === 'HQ') return 720;
    return 0;
}

/**
 * Pure parser for KVS HTML pages (exported for unit tests).
 */
export function parseKvsHtml(html: string, pageUrl: string): KvsExtracted | null {
    const licenseCode = /license_code\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] ?? '';
    const title = /video_title\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] ?? extractPageTitle(html);

    const qualities: { quality: number; url: string }[] = [];

    const addCandidate = (rawUrl: string | undefined, quality: number) => {
        if (!rawUrl) return;
        let url = unescapeHtml(rawUrl).trim();
        if (
            !url ||
            (url.startsWith('get_file') === false &&
                !url.startsWith('http') &&
                !url.startsWith('/') &&
                !url.startsWith('function/'))
        ) {
            return;
        }
        if (url.startsWith('function/')) {
            url = decryptKvsUrl(url, licenseCode);
        }
        if (url.startsWith('function/')) return; // failed to decrypt
        try {
            const abs = new URL(url, pageUrl).toString();
            if (/^https?:\/\//i.test(abs)) {
                qualities.push({ quality, url: abs });
            }
        } catch {
            // ignore invalid
        }
    };

    // 1. Named quality pairs: video_url_text: '720p', video_alt_url_text: '1080p', etc.
    for (const m of html.matchAll(
        /([a-z0-9_]+)_text\s*:\s*['"](\d+p?(?:\s*(?:HD|FHD|HQ|2K|4K))?|(?:HD|FHD|HQ|2K|4K))['"]/gi,
    )) {
        const varName = m[1];
        const q = parseQualityText(m[2]);
        const urlRe = new RegExp(`${varName}\\s*:\\s*['"]((?:https?:|/|function/0/)[^'"<>]+)['"]`);
        const urlM = urlRe.exec(html);
        if (urlM) addCandidate(urlM[1], q);
    }

    // 2. Direct video_alt_url4..video_url fallbacks
    const orderedKeys: [string, number][] = [
        ['video_alt_url4', 2160],
        ['video_alt_url3', 1440],
        ['video_alt_url2', 1080],
        ['video_alt_url', 720],
        ['video_url', 480],
    ];
    for (const [key, fallbackQ] of orderedKeys) {
        const re = new RegExp(`\\b${key}\\s*:\\s*['"]((?:https?:|/|function/0/)[^'"<>]+)['"]`);
        const m = re.exec(html);
        if (m) addCandidate(m[1], fallbackQ);
    }

    if (qualities.length > 0) {
        qualities.sort((a, b) => b.quality - a.quality);
        return {
            url: qualities[0].url,
            quality: qualities[0].quality,
            title: title ? unescapeHtml(title).trim() : undefined,
        };
    }

    // 3. Fallback to generic sources/HTML5 extractor
    const generic = extractMediaCandidates(html, pageUrl);
    if (generic.length > 0) {
        return {
            url: generic[0].url,
            quality: generic[0].quality,
            title: title ? unescapeHtml(title).trim() : undefined,
        };
    }

    return null;
}

/** JD CamwhoreshdCom.getDllink: the player lives in a cross-domain `/embed/<id>` iframe. */
export function findKvsEmbedUrl(html: string, pageUrl: string): string | undefined {
    return extractEmbedIframes(html, pageUrl).find((u) => /\/embed\/\d+/.test(u));
}

/** JD KernelVideoSharingComV2.isOfflineWebsite: redirect to the site root or /404.php|/410.php = gone. */
export function isKvsOfflinePath(pageUrl: string): boolean {
    try {
        const { pathname } = new URL(pageUrl);
        return pathname === '/' || /^\/4(?:04|10)\.php/i.test(pathname);
    } catch {
        return false;
    }
}

/** JD KernelVideoSharingComV2.isOfflineWebsite page markers (JD lines 1192-1202). */
const KVS_OFFLINE_HTML: RegExp[] = [
    /location\.href = '\/404\.php'/i,
    />\s*(?:Sorry, this video was deleted per copyright owner request|Video has been removed due to a violation of the Terms and Conditions|Deleted by the owner request|This video has been removed|Video removed due to DMCA|Video is not found)/i,
    />\s*DMCA Takedown, This video was deleted per/i,
    />\s*This video no longer exists/i,
    />\s*The video has been deleted/i,
];

export function isKvsOfflineHtml(html: string): boolean {
    return KVS_OFFLINE_HTML.some((re) => re.test(html));
}

/** JD getWorkingDomain: a URL whose host contains a dead domain is fetched from the plugin's main domain. */
export function applyKvsWorkingDomain(
    url: string,
    entry: Pick<PluginCatalogEntry, 'deadDomains' | 'mainDomain'>,
): string {
    if (!entry.mainDomain) return url;
    try {
        const u = new URL(url);
        const host = u.hostname.toLowerCase();
        if (host === entry.mainDomain.toLowerCase()) return url;
        if (!entry.deadDomains.some((d) => host.includes(d.toLowerCase()))) return url;
        u.hostname = entry.mainDomain;
        return u.toString();
    } catch {
        return url;
    }
}

function isKvsEmbedUrl(url: string): boolean {
    try {
        return /\/embed\/\d+/i.test(new URL(url).pathname);
    } catch {
        return false;
    }
}

/**
 * JD KernelVideoSharingComV2.findRealVideoURLOnEmbedPage: the content page an embed player points to.
 * The FUID-based patterns require the embed's FUID in the URL, so an unrelated link cannot match.
 */
export function findKvsRealUrlOnEmbed(html: string, embedUrl: string): string | undefined {
    if (/video_alt_url_redirect\s*:\s*'1'/.test(html)) {
        const alt = /video_alt_url\s*:\s*'(https?:\/\/[^<>"']+)'/.exec(html)?.[1];
        if (alt) return alt;
    }
    let fuid: string | undefined;
    try {
        fuid = /\/embed\/(\d+)/i.exec(new URL(embedUrl).pathname)?.[1];
    } catch {
        return undefined;
    }
    if (!fuid) return undefined;
    const patterns = [
        `https?://[^/"']+/videos?/[^/?#<>"]+-${fuid}`,
        `https?://[^/"']+/videos?/${fuid}/[^/?#<>"]+/?`,
        `https?://[^/"']+/${fuid}/[^/?#<>"]+/?`,
        `https?://[^/"']+/${fuid}/?`,
    ];
    for (const p of patterns) {
        const m = new RegExp(`(${p})`).exec(html);
        if (m) return m[1];
    }
    return undefined;
}

/** JD getDllink override (spec regexes, first hit wins) before the generic KVS flashvars parse. */
function extractKvs(html: string, pageUrl: string, spec: PluginSpec): KvsExtracted | null {
    const override = runSpecRegexes(html, spec.regexes, pageUrl)[0];
    if (override) return { url: override, quality: 0, title: extractPageTitle(html) };
    return parseKvsHtml(html, pageUrl);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
    const spec = getPluginSpec('hoster', ctx.entry.id);
    const fetchUrl = applyKvsWorkingDomain(ctx.url, ctx.entry);

    const resp = await fetchWithTimeout(fetchUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: video not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || fetchUrl;
    if (pageUrl !== fetchUrl && isKvsOfflinePath(pageUrl)) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    const html = await resp.text();
    if (isKvsOfflineHtml(html) || matchesOfflineSpec(html, spec.offlineRegexes)) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    let playerUrl = pageUrl;
    let extracted: KvsExtracted | null = null;
    if (isKvsEmbedUrl(pageUrl)) {
        // JD: an embed URL is replaced by the real content page it points to (better quality, real title)
        const realUrl = findKvsRealUrlOnEmbed(html, pageUrl);
        if (realUrl) {
            try {
                const realResp = await fetchWithTimeout(realUrl, {
                    jar: ctx.jar,
                    headers: { ...headers, Referer: pageUrl },
                    timeoutMs: 15000,
                });
                const realHtml = realResp.ok ? await realResp.text() : '';
                const realPage = realResp.url || realUrl;
                if (realHtml && !isKvsOfflineHtml(realHtml) && !matchesOfflineSpec(realHtml, spec.offlineRegexes)) {
                    extracted = extractKvs(realHtml, realPage, spec);
                    if (extracted) playerUrl = realPage;
                }
            } catch {
                // keep the embed page below
            }
        }
    }
    if (!extracted) extracted = extractKvs(html, pageUrl, spec);
    const embedUrl = extracted ? undefined : findKvsEmbedUrl(html, pageUrl);
    if (embedUrl) {
        const embedResp = await fetchWithTimeout(embedUrl, {
            jar: ctx.jar,
            headers: { ...headers, Referer: pageUrl },
            timeoutMs: 15000,
        });
        if (embedResp.ok) {
            playerUrl = embedResp.url || embedUrl;
            extracted = extractKvs(await embedResp.text(), playerUrl, spec);
        }
    }

    if (!extracted) {
        if (hasCaptchaChallenge(html)) {
            return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
        }
        if (looksOffline(html)) {
            return { success: false, error: `${ctx.entry.id}: video offline` };
        }
        return { success: false, error: `${ctx.entry.id}: KVS flashvars/video_url not found` };
    }

    let finalUrl = extracted.url;
    // Resolve KVS /get_file/ signed redirect if present (avoid downloading body)
    if (finalUrl.includes('/get_file/')) {
        try {
            const probe = await fetchWithTimeout(finalUrl, {
                method: 'HEAD',
                jar: ctx.jar,
                headers: { ...headers, Referer: playerUrl },
                redirect: 'manual',
                timeoutMs: 10000,
            });
            const loc = probe.headers.get('location');
            if (loc && probe.status >= 300 && probe.status < 400) {
                finalUrl = new URL(loc, finalUrl).toString();
            }
        } catch {
            // Keep original /get_file/ URL; mpv will follow with Referer
        }
    }

    const outHeaders: Record<string, string> = { Referer: playerUrl };
    if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();

    return {
        success: true,
        url: finalUrl,
        name: extracted.title,
        referer: playerUrl,
        headers: outHeaders,
    };
}
