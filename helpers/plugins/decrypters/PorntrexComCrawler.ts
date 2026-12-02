/**
 * PorntrexComCrawler decrypter (porntrex.com albums and playlists). Port of JDownloader's
 * decrypter/PorntrexComCrawler.java. Albums: image links on the page. Playlists: the video list comes from the
 * site's `get_block` AJAX block, paged with `from1=<n>`; the static jd_folder_spec engine only sees the first page.
 */
// JD-SYNC: decrypter/PorntrexComCrawler.java:94-182

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const ALBUM_RE = /^https?:\/\/[^/]+\/albums\/\d+\/[a-z0-9-]+\/?$/i;
const SLUG_RE = /\/(?:playlists|albums)\/\d+\/([a-z0-9-]+)/i;
const MIN_ITEMS_PER_PAGE = 4;
const MAX_PAGES = 200;

export function porntrexAlbumUrls(html: string): string[] {
    return [...html.matchAll(/href="(https?:\/\/[^"]+)" class="item" rel="images"/g)].map((m) => m[1]);
}

export function porntrexPlaylistUrls(html: string): string[] {
    return [...html.matchAll(/data-playlist-item="(https?:\/\/[^"]*\/video\/\d+\/[a-z0-9-]+)"/g)].map((m) => m[1]);
}

export function porntrexHasNextPage(html: string, nextPage: number): boolean {
    return new RegExp(`from1:0*${nextPage}`).test(html);
}

export function porntrexPlaylistPageUrl(contentUrl: string, page: number): string {
    const query = `mode=async&function=get_block&block_id=playlist_view_playlist_view_dev&sort_by=added2fav_date&_=${Date.now()}&from1=${page}`;
    return `${contentUrl}?${query}`;
}

function slugTitle(slug: string): string {
    return slug.replace(/-/g, ' ').trim();
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const contentUrl = ctx.url.replace(/^http:\/\//i, 'https://');
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const slug = SLUG_RE.exec(contentUrl)?.[1] ?? '';

    if (ALBUM_RE.test(contentUrl)) {
        const resp = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (resp.status === 404) return { success: false, error: 'PorntrexComCrawler: album not found (HTTP 404)' };
        if (!resp.ok) return { success: false, error: `PorntrexComCrawler: HTTP ${resp.status}` };
        const urls = porntrexAlbumUrls(await resp.text());
        if (urls.length === 0) return { success: false, error: 'PorntrexComCrawler: no images found in album' };
        const items: CrawlItem[] = urls.map((url) => ({
            url,
            name: /([^/]+)\/$/.exec(url)?.[1],
            referer: contentUrl,
        }));
        return { success: true, title: slugTitle(slug), items };
    }

    const seen = new Set<string>();
    const items: CrawlItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
        const resp = await fetchWithTimeout(porntrexPlaylistPageUrl(contentUrl, page), {
            jar: ctx.jar,
            headers,
            timeoutMs: 15000,
        });
        if (!resp.ok) {
            if (page === 1) {
                return { success: false, error: `PorntrexComCrawler: HTTP ${resp.status} for playlist` };
            }
            break;
        }
        const html = await resp.text();
        let added = 0;
        for (const url of porntrexPlaylistUrls(html)) {
            if (seen.has(url)) continue;
            seen.add(url);
            const name = /([a-z0-9-]+)$/i.exec(url)?.[1];
            items.push({ url, name: name ? `${slugTitle(name)}.mp4` : undefined, referer: contentUrl });
            added++;
        }
        if (!porntrexHasNextPage(html, page + 1) || added < MIN_ITEMS_PER_PAGE) break;
    }
    if (items.length === 0) return { success: false, error: 'PorntrexComCrawler: no videos found in playlist' };
    return { success: true, title: slugTitle(slug), items };
}
