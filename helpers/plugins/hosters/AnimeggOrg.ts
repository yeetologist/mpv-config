/**
 * AnimeggOrg resolver (animegg.org).
 * Port of JDownloader's hoster/AnimeggOrg.java:
 * 1. When the given URL is not already an `/embed/<id>` page, follow the `<iframe>`
 *    srcs ending in `/embed/<id>` until one carries `videoSources` (lines 87-108).
 * 2. Parse `videoSources = [{label,file}, ...]` and pick the highest `NNNp` label
 *    (lines 114-131, 181-183).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const SOURCES_RE = /videoSources\s*=\s*(\[[\s\S]*?\]);/i;
const OBJECT_RE = /\{[^{}]*\}/g;
const EMBED_RE = /^https?:\/\/[^/]+\/embed\/\d+/i;

interface AnimeggSource {
    label?: unknown;
    file?: unknown;
}

function qualityOf(label: string): number {
    const digits = /(\d+)p/i.exec(label)?.[1];
    return digits ? Number.parseInt(digits, 10) : -1;
}

function pickBest(sources: AnimeggSource[]): string | null {
    let best: string | null = null;
    let bestQuality = -1;
    for (const source of sources) {
        if (!source || typeof source !== 'object') continue;
        const file = typeof source.file === 'string' ? source.file : null;
        if (!file) continue;
        const quality = qualityOf(typeof source.label === 'string' ? source.label : '');
        if (quality > bestQuality) {
            bestQuality = quality;
            best = file;
        }
    }
    return best;
}

export function findAnimeggEmbedUrls(html: string, baseUrl: string): string[] {
    const out: string[] = [];
    for (const m of html.matchAll(/<iframe\b[^>]*src=["']([^"']*\/embed\/\d+[^"']*)["']/gi)) {
        try {
            out.push(new URL(m[1], baseUrl).toString());
        } catch {
            // ignore malformed iframe src
        }
    }
    return out;
}

export function parseAnimeggSources(html: string): string | null {
    const raw = SOURCES_RE.exec(html)?.[1];
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return pickBest(parsed as AnimeggSource[]);
    } catch {
        // Fall through to the lenient object scan below.
    }

    // `videoSources` is JS, so keys/quotes are not always strict JSON.
    const sources: AnimeggSource[] = [];
    for (const obj of raw.match(OBJECT_RE) ?? []) {
        const file = /["']?file["']?\s*:\s*["']([^"']+)["']/i.exec(obj)?.[1];
        const label = /["']?label["']?\s*:\s*["']([^"']*)["']/i.exec(obj)?.[1];
        if (file) sources.push({ file, label });
    }
    return pickBest(sources);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'AnimeggOrg: video not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `AnimeggOrg: HTTP ${page.status}` };
    }

    let pageUrl = page.url || ctx.url;
    const html = await page.text();
    if (
        html.includes('<img src="../images/animegg-unavailable.jpg" style="width: 100%">') ||
        /<img src="\.\.\/images\/animegg-unavailable\.jpg"/.test(html) ||
        />\s*No {2}videos exist for this episode/.test(html)
    ) {
        return { success: false, error: 'AnimeggOrg: video offline' };
    }

    let media = parseAnimeggSources(html);
    if (!media && !EMBED_RE.test(pageUrl)) {
        for (const embed of findAnimeggEmbedUrls(html, pageUrl)) {
            const embedResp = await fetchWithTimeout(embed, {
                jar: ctx.jar,
                headers: { ...headers, Referer: pageUrl },
                timeoutMs: 15000,
            });
            if (!embedResp.ok) continue;
            const found = parseAnimeggSources(await embedResp.text());
            if (found) {
                media = found;
                pageUrl = embedResp.url || embed;
                break;
            }
        }
    }

    if (!media) {
        return { success: false, error: 'AnimeggOrg: videoSources not found' };
    }
    return { success: true, url: media, referer: pageUrl, headers: { Referer: pageUrl } };
}
