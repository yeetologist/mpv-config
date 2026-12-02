/**
 * PeerTubeCrawler decrypter (joinpeertube.org and every instance domain).
 * Port of JDownloader's decrypter/PeerTubeCrawler.java: reads the channel total from a
 * `count=0` API call, then pages `/api/v1/video-channels/<channel>/videos` and emits
 * `url` (or `embedPath`) for each video.
 */
// JD-SYNC: decrypter/PeerTubeCrawler.java:88-171 (channel API + total + paginated videos)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const CHANNEL_PATH_RE = /\/(?:c|a)\/([^/]+)\/videos/i;
const MAX_PAGES = 40;
const PAGE_SIZE = 25;

export interface PeerTubeVideosPayload {
    total?: number;
    data?: Array<{ url?: string; embedPath?: string }>;
}

/** Emits every supported video URL from one API page (`PeerTubeCrawler.java:128-152`). */
export function parsePeerTubeVideos(payload: PeerTubeVideosPayload, origin: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    for (const video of payload.data ?? []) {
        let raw = video.url;
        if (!raw && video.embedPath) {
            try {
                raw = new URL(video.embedPath, origin).toString();
            } catch {
                continue;
            }
        }
        if (!raw) continue;
        try {
            items.push({ url: new URL(raw, origin).toString() });
        } catch {
            // ignore malformed entry
        }
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    let pageUrl: URL;
    try {
        pageUrl = new URL(ctx.url);
    } catch {
        return { success: false, error: 'PeerTubeCrawler: invalid URL' };
    }
    const channelM = CHANNEL_PATH_RE.exec(pageUrl.pathname);
    if (!channelM) {
        return { success: false, error: 'PeerTubeCrawler: unsupported channel URL' };
    }
    const channelName = decodeURIComponent(channelM[1]);
    const channelNameEncoded = encodeURIComponent(channelName);
    const origin = pageUrl.origin;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: `${origin}/c/${channelNameEncoded}/videos?s=1`,
    };
    const apiBase = `${origin}/api/v1/video-channels/${channelNameEncoded}`;

    // JD first fetches channel metadata (404 check), then a count=0 request for the total.
    const channelResp = await fetchWithTimeout(apiBase, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (channelResp.status === 404) {
        return { success: false, error: 'PeerTubeCrawler: channel not found (HTTP 404)' };
    }
    if (!channelResp.ok) {
        return { success: false, error: `PeerTubeCrawler: HTTP ${channelResp.status}` };
    }
    const totalResp = await fetchWithTimeout(`${apiBase}/videos?start=0&count=0&sort=-publishedAt`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (!totalResp.ok) {
        return { success: false, error: `PeerTubeCrawler: HTTP ${totalResp.status}` };
    }
    let total = 0;
    try {
        total = Number(((await totalResp.json()) as PeerTubeVideosPayload).total ?? 0);
    } catch {
        return { success: false, error: 'PeerTubeCrawler: invalid JSON response' };
    }
    if (total === 0) {
        return { success: false, error: `PeerTubeCrawler: empty channel ${channelName}` };
    }

    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    let start = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
        const apiUrl = `${apiBase}/videos?start=${start}&count=${PAGE_SIZE}&sort=-publishedAt&skipCount=true&nsfw=both`;
        const resp = await fetchWithTimeout(apiUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) {
            return { success: false, error: `PeerTubeCrawler: HTTP ${resp.status}` };
        }
        let payload: PeerTubeVideosPayload;
        try {
            payload = (await resp.json()) as PeerTubeVideosPayload;
        } catch {
            return { success: false, error: 'PeerTubeCrawler: invalid JSON response' };
        }
        const pageItems = parsePeerTubeVideos(payload, origin);
        let duplicated = false;
        for (const item of pageItems) {
            if (seen.has(item.url)) {
                // JD stops the whole channel loop on the first duplicate URL.
                duplicated = true;
                break;
            }
            seen.add(item.url);
            item.referer = ctx.url;
            items.push(item);
        }
        if (duplicated) break;
        const pageSize = payload.data?.length ?? 0;
        if (items.length >= total || pageSize < PAGE_SIZE || pageSize === 0) break;
        start += pageSize;
    }
    if (items.length === 0) {
        return { success: false, error: 'PeerTubeCrawler: no videos extracted' };
    }
    return { success: true, title: channelName, items };
}
