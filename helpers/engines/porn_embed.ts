/**
 * PornEmbedParser engine (~38 embed/mirror crawler decrypters).
 * Port of JDownloader's decrypter/PornEmbedParser.java:
 * - Extracts embedded iframes, external hoster links, and direct video streams
 * - Skips self-links and ad/social embeds
 * - Hands items to chain.ts (1 item chains in-process; >1 emits .m3u8 playlist)
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../lib/plugin_types.ts';
import { extractEmbedIframes, extractMediaCandidates, extractPageTitle, looksOffline } from './generic_media.ts';

const SKIP_EMBED_HOSTS =
    /(?:google|googletagmanager|googlesyndication|doubleclick|facebook|twitter|x\.com|instagram|tiktok|reddit|pinterest|disqus|cloudflare|recaptcha|hcaptcha|exoclick|juicyads|trafficjunky|tsyndicate|chaturbate|stripchat|bongacams|livejasmin)/i;

export function parsePornEmbedHtml(
    html: string,
    pageUrl: string,
    selfHost: string,
): { title?: string; items: CrawlItem[] } {
    const title = extractPageTitle(html);
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    const add = (rawUrl: string, label?: string) => {
        try {
            const abs = new URL(unescapeHtml(rawUrl).trim(), pageUrl).toString();
            if (!/^https?:\/\//i.test(abs)) return;
            const u = new URL(abs);
            const h = u.hostname.toLowerCase().replace(/^www\./, '');
            if (SKIP_EMBED_HOSTS.test(h)) return;
            if (seen.has(abs)) return;
            seen.add(abs);
            items.push({ url: abs, name: label || title, referer: pageUrl });
        } catch {
            // ignore
        }
    };

    // 1. Iframes (excluding self-page loops unless /embed)
    for (const iframeUrl of extractEmbedIframes(html, pageUrl)) {
        try {
            const ih = new URL(iframeUrl).hostname.toLowerCase().replace(/^www\./, '');
            if (ih === selfHost && !/embed|player/i.test(iframeUrl)) continue;
            add(iframeUrl);
        } catch {
            // ignore
        }
    }

    // 2. External player/mirror links inside data-embed / data-url / data-video
    for (const m of html.matchAll(/data-(?:embed|video|src|url|player)=["']((?:https?:)?\/\/[^"']+)["']/gi)) {
        add(m[1]);
    }

    // 3. Direct self-hosted MP4/HLS candidates if no external embeds were found (or alongside)
    if (items.length === 0) {
        for (const cand of extractMediaCandidates(html, pageUrl)) {
            add(cand.url, title);
        }
    }

    return { title, items };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: page not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const { title, items } = parsePornEmbedHtml(html, pageUrl, ctx.host);

    if (items.length === 0) {
        if (looksOffline(html)) {
            return { success: false, error: `${ctx.entry.id}: video offline or removed` };
        }
        return { success: false, error: `${ctx.entry.id}: no embedded videos found` };
    }

    return { success: true, title, items };
}
