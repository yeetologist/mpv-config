import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const videosSchema = schema.object({
    total: schema.optional(schema.number),
    data: schema.optional(
        schema.array(schema.object({ url: schema.optional(schema.text), embedPath: schema.optional(schema.text) })),
    ),
});

const CHANNEL_PATH_RE = /\/(?:c|a)\/([^/]+)\/videos/i;
const MAX_PAGES = 40;
const PAGE_SIZE = 25;

export interface PeerTubeVideosPayload {
    total?: number;
    data?: Array<{ url?: string; embedPath?: string }>;
}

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
        } catch {}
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
    const channelName = decodeURIComponent(required(channelM[1]));
    const channelNameEncoded = encodeURIComponent(channelName);
    const origin = pageUrl.origin;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: `${origin}/c/${channelNameEncoded}/videos?s=1`,
    };
    const apiBase = `${origin}/api/v1/video-channels/${channelNameEncoded}`;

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
        total = Number(schema.read(await schema.response(totalResp), videosSchema).total ?? 0);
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
            payload = schema.read(await schema.response(resp), videosSchema);
        } catch {
            return { success: false, error: 'PeerTubeCrawler: invalid JSON response' };
        }
        const pageItems = parsePeerTubeVideos(payload, origin);
        let duplicated = false;
        for (const item of pageItems) {
            if (seen.has(item.url)) {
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
