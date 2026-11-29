/**
 * Declarative Java-spec folder/album/playlist/series decrypter engine (`jd_folder_spec`).
 * Uses per-plugin regexes, JSON keys, and HTTP-link flags extracted from jdownloader_mirror.
 * Hands items to chain.ts (>1 item ALWAYS emits .m3u8; 1 item chains in-process or hands off to yt-dlp).
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext, PluginSpec } from '../lib/plugin_types.ts';
import { extractSpecJsonUrls, getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { extractEmbedIframes, extractMediaCandidates, extractPageTitle, looksOffline } from './generic_media.ts';

const SKIP_NAV_RE =
    /(?:facebook\.com|twitter\.com|x\.com|instagram\.com|pinterest\.com|reddit\.com|t\.me\/share|mailto:|javascript:|\/login|\/register|\/privacy|\/terms|\/dmca|\/contact)/i;

export function extractFolderItemsFromHtml(
    html: string,
    pageUrl: string,
    selfHost: string,
    spec: PluginSpec,
): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    const add = (rawUrl: string, name?: string) => {
        try {
            const abs = new URL(unescapeHtml(rawUrl).trim(), pageUrl).toString();
            if (!/^https?:\/\//i.test(abs) || abs === pageUrl) return;
            if (SKIP_NAV_RE.test(abs)) return;
            if (seen.has(abs)) return;
            seen.add(abs);
            items.push({ url: abs, name, referer: pageUrl });
        } catch {
            // ignore
        }
    };

    // 1. Java-extracted regexes & JSON keys
    for (const u of runSpecRegexes(html, spec.regexes, pageUrl)) add(u);
    for (const u of extractSpecJsonUrls(html, spec.jsonKeys, pageUrl)) add(u);

    // 2. Embedded video iframes
    for (const iframeUrl of extractEmbedIframes(html, pageUrl)) add(iframeUrl);

    // 3. External links if plugin uses HTMLParser.getHttpLinks
    if (spec.usesHttpLinks && items.length === 0) {
        for (const m of html.matchAll(/href=["'](https?:\/\/[^"'<>\s]+)["']/gi)) {
            try {
                const h = new URL(m[1]).hostname.toLowerCase().replace(/^www\./, '');
                if (h !== selfHost) add(m[1]);
            } catch {
                // ignore
            }
        }
    }

    // 4. Direct media candidates fallback
    if (items.length === 0) {
        for (const cand of extractMediaCandidates(html, pageUrl)) {
            add(cand.url);
        }
    }

    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const spec = getPluginSpec('decrypter', ctx.entry.id);
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: folder/page not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (matchesOfflineSpec(html, spec.offlineRegexes)) {
        return { success: false, error: `${ctx.entry.id}: folder offline or removed` };
    }

    const title = extractPageTitle(html) || ctx.entry.id;
    const items = extractFolderItemsFromHtml(html, pageUrl, ctx.host, spec);
    if (items.length === 0) {
        if (looksOffline(html)) {
            return { success: false, error: `${ctx.entry.id}: folder offline` };
        }
        return { success: false, error: `${ctx.entry.id}: no items extracted from folder` };
    }

    return { success: true, title, items };
}
