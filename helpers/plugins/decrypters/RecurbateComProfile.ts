/**
 * RecurbateComProfile decrypter (recu.me and mirrors).
 * Port of JDownloader's decrypter/RecurbateComProfile.java: walks a performer profile
 * page by page, emitting `/video/<id>/play` links for every recording.
 */
// JD-SYNC: decrypter/RecurbateComProfile.java:74-143 (dead-domain rewrite, play links, pagination)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const VIDEO_RE = /(\/video\/\d+\/play)/g;
const MAX_PAGES = 50;

/** Replaces a known-dead mirror host with the plugin's main domain (`RecurbateComProfile.java:81-86`). */
export function rewriteRecurbateHost(rawUrl: string, deadDomains: string[], mainDomain: string): string {
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.toLowerCase().replace(/^www\./, '');
        if (!deadDomains.includes(host)) return rawUrl;
        url.hostname = mainDomain;
        return url.toString();
    } catch {
        return rawUrl;
    }
}

/** `(/performer/<slug>/page/<n>)` pagination link for the next page. */
export function findRecurbateNextPage(html: string, usernameSlug: string, page: number): string | null {
    return (
        new RegExp(`(/performer/${usernameSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/page/${page + 1})`).exec(
            html,
        )?.[1] ?? null
    );
}

/** `/video/<id>/play` URLs on one profile page, deduped. */
export function parseRecurbateProfilePage(html: string, pageUrl: string, seen: Set<string>): CrawlItem[] {
    const items: CrawlItem[] = [];
    for (const m of html.matchAll(VIDEO_RE)) {
        const path = m[1];
        if (seen.has(path)) continue;
        seen.add(path);
        try {
            items.push({ url: new URL(path, pageUrl).toString() });
        } catch {
            // ignore malformed entry
        }
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const mainDomain = ctx.entry.mainDomain || 'recu.me';
    let pageUrl = rewriteRecurbateHost(ctx.url, ctx.entry.deadDomains ?? [], mainDomain);
    const usernameSlug = /\/performer\/([^/]+)/.exec(ctx.url)?.[1] ?? '';
    const username = decodeURIComponent(usernameSlug);
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const seen = new Set<string>();
    const items: CrawlItem[] = [];

    for (let page = 1; page <= MAX_PAGES; page++) {
        const resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (resp.status === 404) {
            return { success: false, error: 'RecurbateComProfile: profile not found (HTTP 404)' };
        }
        if (!resp.ok) {
            return { success: false, error: `RecurbateComProfile: HTTP ${resp.status}` };
        }
        const currentUrl = resp.url || pageUrl;
        const html = await resp.text();
        if (page === 1 && !html.includes('/video/')) {
            return { success: false, error: 'RecurbateComProfile: no videos found on profile' };
        }
        const pageItems = parseRecurbateProfilePage(html, currentUrl, seen);
        if (pageItems.length === 0) break;
        for (const item of pageItems) items.push({ ...item, referer: currentUrl });

        const nextPage = usernameSlug ? findRecurbateNextPage(html, usernameSlug, page) : null;
        if (!nextPage) break;
        pageUrl = new URL(nextPage, currentUrl).toString();
    }

    if (items.length === 0) {
        return { success: false, error: 'RecurbateComProfile: no videos found' };
    }
    return { success: true, title: username || ctx.entry.id, items };
}
