/**
 * DeluxemusicTvPlaylist decrypter (deluxemusic.de / deluxemusic.tv).
 * Port of JDownloader's decrypter/DeluxemusicTvPlaylist.java:
 * Embed ids are read from the page (`dataId: "<uuid>"`, fallback `id="player3q" data-id="<uuid>"`)
 * and turned into 3Q SDN player config URLs.
 */
// JD-SYNC: decrypter/DeluxemusicTvPlaylist.java:75-96 (findVideos)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** Config urls for every embedded 3Q SDN video id found on the page (DeluxemusicTvPlaylist.java:81-94). */
export function extractDeluxemusicConfigUrls(html: string): string[] {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const re of [/dataId\s*:\s*"([a-f0-9-]+)"/gi, /id="player3q" data-id="([a-f0-9-]+)"/gi]) {
        for (const m of html.matchAll(re)) {
            if (seen.has(m[1])) continue;
            seen.add(m[1]);
            ids.push(m[1]);
        }
    }
    return ids.map((id) => `https://playout.3qsdn.com/config/${id}?key=0&timestamp=0`);
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'DeluxemusicTvPlaylist: page not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `DeluxemusicTvPlaylist: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const urls = extractDeluxemusicConfigUrls(html);
    if (urls.length === 0) {
        return { success: false, error: 'DeluxemusicTvPlaylist: no embedded video ids found' };
    }
    const items: CrawlItem[] = urls.map((url) => ({ url, referer: pageUrl }));
    return { success: true, title: 'Deluxemusic', items };
}
