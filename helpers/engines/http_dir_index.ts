/**
 * GenericHTTPDirectoryIndexCrawler engine (Apache/Nginx/Cloudflare Workers directory indexes).
 * Port of JDownloader's decrypter/GenericHTTPDirectoryIndexCrawler.java:
 * Extracts playable media file links from HTML directory listings -> .m3u8 playlist.
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../lib/plugin_types.ts';
import { extractPageTitle } from './generic_media.ts';

const MEDIA_EXT_RE = /\.(?:mp4|mkv|avi|mov|webm|ts|flv|m4v|wmv|mpg|mpeg|m3u8|mp3|flac|m4a|aac|wav|ogg|opus)(?:[?#]|$)/i;

export function parseHttpDirectoryHtml(html: string, baseUrl: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi)) {
        const rawHref = unescapeHtml(m[1]).trim();
        const rawText = unescapeHtml(m[2]).trim();
        if (!rawHref || rawHref.startsWith('?') || rawHref === '../' || rawHref === './' || rawHref.startsWith('#')) {
            continue;
        }
        try {
            const abs = new URL(rawHref, baseUrl).toString();
            if (!/^https?:\/\//i.test(abs)) continue;
            if (!MEDIA_EXT_RE.test(abs)) continue;
            if (seen.has(abs)) continue;
            seen.add(abs);
            const fallbackName = decodeURIComponent(abs.split('/').pop()?.split('?')[0] || 'Media');
            items.push({ url: abs, name: rawText && rawText !== abs ? rawText : fallbackName, referer: baseUrl });
        } catch {
            // ignore
        }
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const items = parseHttpDirectoryHtml(html, pageUrl);
    if (items.length === 0) {
        return { success: false, error: `${ctx.entry.id}: no playable media files in directory index` };
    }
    return {
        success: true,
        title: extractPageTitle(html) || ctx.host,
        items,
    };
}
