/**
 * Shared media extractor helper for HTML5, JWPlayer, Video.js, Plyr, packed JS,
 * iframe embeds, and optional Playwright network sniffing (<=15s).
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import { sniffMediaUrl } from '../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { decodeHexEscapes, decodeUnicodeEscapes, unpackAllPackers } from '../lib/unpack.ts';

const CAPTCHA_RE = /(?:g-recaptcha|h-captcha|cf-turnstile|challenges\.cloudflare\.com\/turnstile|\/captchas\/)/i;
const OFFLINE_RE =
    /(?:file\s+(?:not\s+found|was\s+(?:deleted|removed))|video\s+(?:not\s+found|has\s+been\s+removed|is\s+unavailable)|404\s+not\s+found)/i;

export function hasCaptchaChallenge(html: string): boolean {
    return CAPTCHA_RE.test(html);
}

export function looksOffline(html: string): boolean {
    return OFFLINE_RE.test(html) && !/<video[\s>]/i.test(html) && !/\.m3u8|\.mp4/i.test(html);
}

export function extractPageTitle(html: string): string | undefined {
    for (const re of [
        /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i,
        /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i,
        /<meta[^>]+name=["']twitter:title["'][^>]*content=["']([^"']+)["']/i,
        /<h1[^>]*>([^<]{2,200})<\/h1>/i,
        /<title[^>]*>([^<]{2,200})<\/title>/i,
    ]) {
        const m = re.exec(html);
        if (m) {
            const t = unescapeHtml(m[1]).trim();
            if (t) return t;
        }
    }
    return undefined;
}

export interface MediaCandidate {
    url: string;
    quality: number;
    kind: 'hls' | 'mp4' | 'other';
}

function qualityScore(label: string | undefined, url: string): number {
    const src = `${label || ''} ${url}`;
    const pMatch = /\b(2160|1440|1080|720|540|480|360|240)p?\b/i.exec(src);
    if (pMatch) return Number.parseInt(pMatch[1], 10);
    if (/\b4k\b/i.test(src)) return 2160;
    if (/\bfhd\b/i.test(src)) return 1080;
    if (/\bhd\b/i.test(src)) return 720;
    return 0;
}

function normalizeMediaUrl(raw: string, baseUrl: string): string | null {
    const cleaned = decodeUnicodeEscapes(decodeHexEscapes(unescapeHtml(raw)))
        .replace(/\\\//g, '/')
        .trim();
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:')) return null;
    try {
        const abs = new URL(cleaned, baseUrl).toString();
        if (!/^https?:\/\//i.test(abs)) return null;
        if (/\.(?:jpg|jpeg|png|webp|gif|svg|css|js|vtt|srt|ico)(?:[?#]|$)/i.test(abs)) return null;
        return abs;
    } catch {
        return null;
    }
}

/**
 * Extract all playable video URLs from raw HTML + any Dean Edwards packed JS blocks.
 */
export function extractMediaCandidates(html: string, baseUrl: string): MediaCandidate[] {
    const corpus = [html, ...unpackAllPackers(html)].join('\n');
    const seen = new Map<string, MediaCandidate>();

    const add = (raw: string, label?: string) => {
        const url = normalizeMediaUrl(raw, baseUrl);
        if (!url) return;
        const kind: MediaCandidate['kind'] = /\.m3u8(?:[?#]|$)/i.test(url)
            ? 'hls'
            : /\.(?:mp4|webm|mkv|flv)(?:[?#]|$)/i.test(url)
              ? 'mp4'
              : 'other';
        const q = qualityScore(label, url);
        const prev = seen.get(url);
        if (!prev || q > prev.quality) {
            seen.set(url, { url, quality: q, kind });
        }
    };

    // 1. JWPlayer / Video.js / Plyr object entries: {file:"...", label:"720p"} or {src:"...", res:1080}
    for (const m of corpus.matchAll(
        /\{\s*[^}]{0,200}?(?:file|src|url)\s*[:=]\s*["']([^"'<>]+\.(?:m3u8|mp4|webm|mpd)[^"'<>]*)["']([^}]{0,120})\}/gi,
    )) {
        const lbl = /(?:label|res|size|quality)\s*[:=]\s*["']?([0-9a-zA-Z]+)["']?/i.exec(m[2])?.[1];
        add(m[1], lbl);
    }

    // 2. HTML5 <source src="..."> / <video src="...">
    for (const m of corpus.matchAll(/<(?:source|video)[^>]+src=["']([^"']+)["']([^>]*)>/gi)) {
        const lbl = /(?:label|title|res|size)=["']([^"']+)["']/i.exec(m[2])?.[1];
        add(m[1], lbl);
    }

    // 3. JSON-LD contentUrl / embedUrl
    for (const m of corpus.matchAll(/"contentUrl"\s*:\s*"([^"]+)"/gi)) {
        add(m[1]);
    }

    // 4. Generic quoted HLS/MP4 URLs in JS
    for (const m of corpus.matchAll(/["']((?:https?:)?\/\/[^"'<>\s]+\.(?:m3u8|mp4)(?:\?[^"'<>\s]*)?)["']/gi)) {
        add(m[1]);
    }

    return Array.from(seen.values()).sort((a, b) => {
        if (b.quality !== a.quality) return b.quality - a.quality;
        // Prefer HLS master or MP4 over unknown
        const rank = (k: MediaCandidate['kind']) => (k === 'mp4' ? 2 : k === 'hls' ? 1 : 0);
        return rank(b.kind) - rank(a.kind);
    });
}

export function extractEmbedIframes(html: string, baseUrl: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/gi)) {
        const raw = unescapeHtml(m[1]).trim();
        if (!raw || raw.startsWith('javascript:') || raw.startsWith('about:')) continue;
        if (/(?:google|facebook|twitter|doubleclick|adsystem|banner|chat|disqus|recaptcha)/i.test(raw)) continue;
        try {
            const abs = new URL(raw, baseUrl).toString();
            if (/^https?:\/\//i.test(abs) && !seen.has(abs)) {
                seen.add(abs);
                out.push(abs);
            }
        } catch {
            // ignore invalid iframe src
        }
    }
    return out;
}

export async function resolveGenericMedia(
    ctx: PluginContext,
    opts: { allowPlaywright?: boolean; referer?: string } = {},
): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...(opts.referer ? { Referer: opts.referer } : {}),
    };

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: media not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const candidates = extractMediaCandidates(html, pageUrl);
    if (candidates.length > 0) {
        return {
            success: true,
            url: candidates[0].url,
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
        };
    }

    // Try first iframe one hop deep
    const iframes = extractEmbedIframes(html, pageUrl);
    for (const iframeUrl of iframes.slice(0, 2)) {
        try {
            const iResp = await fetchWithTimeout(iframeUrl, {
                jar: ctx.jar,
                headers: { ...headers, Referer: pageUrl },
                timeoutMs: 12000,
            });
            if (!iResp.ok) continue;
            const iHtml = await iResp.text();
            const iCands = extractMediaCandidates(iHtml, iResp.url || iframeUrl);
            if (iCands.length > 0) {
                return {
                    success: true,
                    url: iCands[0].url,
                    name: title || extractPageTitle(iHtml),
                    referer: iResp.url || iframeUrl,
                };
            }
        } catch {
            // try next iframe
        }
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: captcha challenge required`, captcha_required: true };
    }
    if (looksOffline(html)) {
        return { success: false, error: `${ctx.entry.id}: video offline or removed` };
    }

    if (opts.allowPlaywright) {
        const sniffed = await sniffMediaUrl(pageUrl, { timeoutMs: 12000, referer: opts.referer });
        if (sniffed.url) {
            return {
                success: true,
                url: sniffed.url,
                name: title || sniffed.title,
                referer: sniffed.headers?.Referer || pageUrl,
                headers: sniffed.headers,
            };
        }
    }

    return { success: false, error: `${ctx.entry.id}: no playable stream found` };
}
