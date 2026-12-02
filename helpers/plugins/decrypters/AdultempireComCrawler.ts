/**
 * AdultempireComCrawler decrypter (adultempire.com). Port of JDownloader's decrypter/AdultempireComCrawler.java
 * (anonymous trailer path): item id -> gw/player trailer page (contentUrl) -> player.digiflix.video/verify JSON
 * (playlist_url) -> HLS master variants. Scene screenshots and scene previews are not ported.
 */
// JD-SYNC: decrypter/AdultempireComCrawler.java:101-141, 225-285

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { parseHlsMaster } from '../hls_master.ts';

const SITE = 'https://www.adultempire.com';
const VERIFY_URL = 'https://player.digiflix.video/verify';

export function extractAdultempireItemId(url: string, html?: string): string | undefined {
    const embed = /https?:\/\/[^/]+\/gw\/player\/[^/]*item_id=(\d+)/i.exec(url);
    if (embed) return embed[1];
    if (!html) return undefined;
    return /item:\s*'(\d+)'/.exec(html)?.[1] ?? /item:\s*(\d+)/.exec(html)?.[1];
}

export function extractJsonString(text: string, key: string): string | undefined {
    const value = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`).exec(text)?.[1];
    return value ? value.replace(/\\\//g, '/') : undefined;
}

export function adultempireVerifyBody(itemId: string): string {
    return JSON.stringify({
        encrypted_customer_id: null,
        forcehd: false,
        initiate_tracking: false,
        item_id: Number(itemId),
        signature: null,
        stream_type: 'trailer',
        timestamp: null,
    });
}

export function parseAdultempireVerify(json: string): { title?: string; playlistUrl?: string } | undefined {
    try {
        const data = JSON.parse(json) as { item_detail?: { title?: unknown }; playlist_url?: unknown };
        const title = data.item_detail?.title;
        const playlist = data.playlist_url;
        return {
            title: typeof title === 'string' ? title : undefined,
            playlistUrl: typeof playlist === 'string' ? playlist : undefined,
        };
    } catch {
        return undefined;
    }
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    let itemId = extractAdultempireItemId(ctx.url);
    if (!itemId) {
        const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (page.status === 404) return { success: false, error: 'AdultempireComCrawler: not found (HTTP 404)' };
        itemId = extractAdultempireItemId(ctx.url, await page.text());
    }
    if (!itemId) return { success: false, error: 'AdultempireComCrawler: item id not found' };

    const player = await fetchWithTimeout(`${SITE}/gw/player/?type=trailer&item_id=${itemId}`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    const contentUrl = extractJsonString(await player.text(), 'contentUrl');

    const verify = await fetchWithTimeout(VERIFY_URL, {
        jar: ctx.jar,
        method: 'POST',
        body: adultempireVerifyBody(itemId),
        headers: {
            ...headers,
            Accept: 'application/json, text/plain, */*',
            'Content-Type': 'application/json',
            Origin: SITE,
        },
        timeoutMs: 15000,
    });
    const entries = parseAdultempireVerify(await verify.text());
    if (!entries?.playlistUrl) return { success: false, error: 'AdultempireComCrawler: trailer playlist not found' };

    const title = entries.title ?? `item_${itemId}`;
    const items: CrawlItem[] = [];
    if (contentUrl) items.push({ url: contentUrl, name: `${title} - trailer_http.mp4`, referer: SITE });

    const master = await fetchWithTimeout(entries.playlistUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    for (const v of parseHlsMaster(await master.text(), master.url || entries.playlistUrl)) {
        const name = v.height ? `${title} - trailer_hls_${v.height}p.mp4` : `${title} - trailer_hls.mp4`;
        items.push({ url: v.url, name, referer: SITE });
    }
    if (items.length === 0) return { success: false, error: 'AdultempireComCrawler: no trailer streams found' };
    return { success: true, title, items };
}
