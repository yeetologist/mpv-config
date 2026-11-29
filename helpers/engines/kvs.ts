/**
 * KernelVideoSharingComV2 engine (~90 adult/video tube hosters).
 * Faithful port of JDownloader's hoster/KernelVideoSharingComV2.java:
 * - Parses kt_player `flashvars` (`video_url`, `video_alt_url*`, `license_code`)
 * - Decrypts `function/0/https://...` URLs via `decryptKvsUrl`
 * - Selects highest available video quality and resolves `/get_file/` redirects
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { decryptKvsUrl } from '../lib/unpack.ts';
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge, looksOffline } from './generic_media.ts';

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

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: video not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const extracted = parseKvsHtml(html, pageUrl);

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
                headers: { ...headers, Referer: pageUrl },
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

    const outHeaders: Record<string, string> = { Referer: pageUrl };
    if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();

    return {
        success: true,
        url: finalUrl,
        name: extracted.title,
        referer: pageUrl,
        headers: outHeaders,
    };
}
