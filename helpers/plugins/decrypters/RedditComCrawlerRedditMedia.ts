/**
 * RedditComCrawlerRedditMedia decrypter (redditmedia.com).
 * Port of JDownloader's decrypter/RedditComCrawlerRedditMedia.java:
 * 1. `<iframe src=...>` (single result, usually external embed)
 * 2. `data-seek-preview-url=...` (self-hosted Reddit video)
 * 3. `data-hls-url=...` (HLS variant)
 * 4. fallback: every http link on the embed page (misc externally hosted content)
 */
// JD-SYNC: decrypter/RedditComCrawlerRedditMedia.java:66-107
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** First matching playable URL in JD priority order, or null when only the link fallback applies. */
export function parseRedditMediaEmbed(html: string, pageUrl: string): string | null {
    for (const re of [
        /<iframe[^>]*src="((?:https?:)?\/\/[^"]+)/i,
        /data-seek-preview-url="([^"]+)"/i,
        /data-hls-url="([^"]+)"/i,
    ]) {
        const m = re.exec(html);
        if (!m) continue;
        try {
            return new URL(unescapeHtml(m[1]), pageUrl).toString();
        } catch {
            // try the next pattern
        }
    }
    return null;
}

/** JD `HTMLParser.getHttpLinks` fallback (RedditComCrawlerRedditMedia.java:98-105). */
export function extractRedditFallbackLinks(html: string, pageUrl: string): CrawlItem[] {
    const out: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
        const url = unescapeHtml(m[0]).replace(/[.,;:)]+$/, '');
        if (seen.has(url) || url === pageUrl) continue;
        seen.add(url);
        out.push({ url, referer: pageUrl });
    }
    return out;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const idM = /\/mediaembed\/([a-z0-9]+)/i.exec(ctx.url);
    if (!idM) {
        return { success: false, error: 'RedditComCrawlerRedditMedia: unsupported mediaembed URL' };
    }
    // Important: JD always uses "www." (RedditComCrawlerRedditMedia.java:70-71).
    const embedUrl = `https://www.redditmedia.com/mediaembed/${idM[1]}`;
    const resp = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'RedditComCrawlerRedditMedia: media not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `RedditComCrawlerRedditMedia: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || embedUrl;
    if (!pageUrl.includes(idM[1])) {
        return { success: false, error: 'RedditComCrawlerRedditMedia: media not found (redirected)' };
    }
    const html = await resp.text();
    const direct = parseRedditMediaEmbed(html, pageUrl);
    if (direct) {
        return { success: true, title: ctx.entry.id, items: [{ url: direct, referer: pageUrl }] };
    }
    const links = extractRedditFallbackLinks(html, pageUrl);
    if (links.length === 0) {
        return { success: false, error: 'RedditComCrawlerRedditMedia: media not found (no links)' };
    }
    return { success: true, title: ctx.entry.id, items: links };
}
