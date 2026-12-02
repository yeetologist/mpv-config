/**
 * RecordbateComProfile decrypter (recordbate.com).
 * Port of JDownloader's decrypter/RecordbateComProfile.java: walks a performer profile
 * page by page, emitting `/videos/<slug>` links for every clip.
 */
// JD-SYNC: decrypter/RecordbateComProfile.java:67-113 (slug regex, next-page pagination)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const SLUG_RE = /\/videos\/([^<>"/]+)/g;
const MAX_PAGES = 50;

/** Pagination link JD follows: `data-ci-pagination-page` equals the next page number. */
export function findRecordbateNextPage(html: string, page: number): string | null {
    const re = new RegExp(`(/performer/[^/]+/\\d+)" class="page-link" data-ci-pagination-page="${page + 1}">`);
    return re.exec(html)?.[1] ?? null;
}

/** `/videos/<slug>` URLs on one profile page, deduped by slug. */
export function parseRecordbateProfilePage(html: string, pageUrl: string, seen: Set<string>): CrawlItem[] {
    const items: CrawlItem[] = [];
    for (const m of html.matchAll(SLUG_RE)) {
        const slug = m[1];
        if (seen.has(slug)) continue;
        seen.add(slug);
        try {
            items.push({ url: new URL(`/videos/${slug}`, pageUrl).toString(), name: `${slug}.mp4` });
        } catch {
            // ignore malformed entry
        }
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const seen = new Set<string>();
    const items: CrawlItem[] = [];
    let pageUrl = ctx.url;
    let page = 1;

    for (; page <= MAX_PAGES; page++) {
        const resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (resp.status === 404) {
            return { success: false, error: 'RecordbateComProfile: profile not found (HTTP 404)' };
        }
        if (!resp.ok) {
            return { success: false, error: `RecordbateComProfile: HTTP ${resp.status}` };
        }
        const currentUrl = resp.url || pageUrl;
        const html = await resp.text();
        if (page === 1 && !html.includes('/videos/')) {
            return { success: false, error: 'RecordbateComProfile: no videos found on profile' };
        }
        const pageItems = parseRecordbateProfilePage(html, currentUrl, seen);
        if (pageItems.length === 0) break;
        for (const item of pageItems) items.push({ ...item, referer: currentUrl });

        const nextPage = findRecordbateNextPage(html, page);
        if (!nextPage) break;
        pageUrl = new URL(nextPage, currentUrl).toString();
    }

    if (items.length === 0) {
        return { success: false, error: 'RecordbateComProfile: no videos found' };
    }
    const username = /\/performer\/([^/]+)/.exec(ctx.url)?.[1] ?? ctx.entry.id;
    return { success: true, title: username, items };
}
