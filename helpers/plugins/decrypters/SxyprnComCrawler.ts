/**
 * SxyprnComCrawler decrypter (sxyprn.com post, blog and listing pages). Port of JDownloader's
 * decrypter/SxyprnComCrawler.java. A post page yields its video, resolved by the SxyprnCom hoster port; the post's own
 * URL is never emitted (chain.ts would send it straight back here). Blog and listing pages yield their post links, plus
 * `?page=N` links on listings. JD also harvests external links from the post text; that is not reproduced, so a post
 * stays one video item and does not turn into a playlist.
 */
// JD-SYNC: decrypter/SxyprnComCrawler.java:46-149

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { resolve as resolveSxyprnPost } from '../hosters/SxyprnCom.ts';

const POST_ID = '[a-fA-F0-9]{13}';

export function isSxyprnPostUrl(url: string): boolean {
    return new RegExp(`/post/${POST_ID}`).test(url);
}

/** JD crawl of a blog or listing page: post links (only inside post_vid_thumb blocks), then ?page= links. */
export function extractSxyprnListing(html: string, pageUrl: string): string[] {
    const out: string[] = [];
    const add = (raw: string) => {
        try {
            const abs = new URL(unescapeHtml(raw), pageUrl).toString();
            if (abs !== pageUrl && !out.includes(abs)) out.push(abs);
        } catch {
            // ignore malformed link
        }
    };
    const isBlog = new RegExp(`/blog/${POST_ID}/\\d+\\.html`).test(pageUrl);
    const blockRe = isBlog
        ? /<div class='post_el_small'>[\s\S]*?<\/div><\/div>/g
        : /<div class='post_el_small'>[\s\S]*?<\/span>\s*<\/div>\s*<\/a>\s*<\/div>/g;
    for (const block of html.match(blockRe) ?? []) {
        if (!block.includes('post_vid_thumb')) continue;
        if (isBlog) {
            const post = /href='(\/post\/[a-fA-F0-9]{13}(?:\.html)?)/.exec(block)?.[1];
            if (post && /data-title='([^']+)' /.test(block)) add(post);
            continue;
        }
        for (const m of block.matchAll(/href=(?:"|')(\/post\/[a-fA-F0-9]{13}(?:\.html)?)[^<>]*?title='(.*?)'/g))
            add(m[1]);
    }
    if (!isBlog && out.length > 0 && !/[?&]page=/.test(pageUrl)) {
        for (const m of html.matchAll(/<a href=(?:"|')(\/[^/]*?\.html\?page=\d+)/g)) add(m[1]);
    }
    return out;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    if (isSxyprnPostUrl(ctx.url)) {
        const res = await resolveSxyprnPost(ctx);
        if (!res.success || !res.url) {
            return { success: false, error: res.error ?? 'SxyprnComCrawler: no video found' };
        }
        const item: CrawlItem = { url: res.url, name: res.name, referer: res.referer, headers: res.headers };
        return { success: true, title: res.name, items: [item] };
    }

    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'SxyprnComCrawler: page not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `SxyprnComCrawler: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const urls = extractSxyprnListing(await resp.text(), pageUrl);
    if (urls.length === 0) return { success: false, error: 'SxyprnComCrawler: no posts found' };
    const title = /\/([^/]*?)\.html/.exec(pageUrl)?.[1];
    return { success: true, title, items: urls.map((url) => ({ url, referer: pageUrl })) };
}
