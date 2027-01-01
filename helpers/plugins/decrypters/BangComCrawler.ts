import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const PATTERN_VIDEO_DOWNLOAD = /https?:\/\/[^/]+\/video\/download\/([a-z0-9-]+)/i;
const PATTERN_SET = /https?:\/\/[^/]+\/dvd\/[\w-]+\/[a-z0-9-]+/i;
const PATTERN_VIDEO = /^https?:\/\/[^/]+\/video\/[\w-]+\/[a-z0-9-]+/i;

export interface BangComVideoFile {
    url: string;
    height: number;
}

export function parseBangComVideoObject(html: string): { contentUrl?: string; name?: string } {
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        let data: unknown;
        try {
            data = schema.parse(required(m[1]));
        } catch {
            continue;
        }
        for (const item of Array.isArray(data) ? data : [data]) {
            const obj = schema.read(
                item,
                schema.nullable(
                    schema.object({
                        '@type': schema.optional(schema.unknown),
                        contentUrl: schema.optional(schema.unknown),
                        name: schema.optional(schema.unknown),
                    }),
                ),
            );
            if (obj && obj['@type'] === 'VideoObject' && typeof obj.contentUrl === 'string') {
                return compact({
                    contentUrl: obj.contentUrl,
                    name: typeof obj.name === 'string' ? obj.name : undefined,
                });
            }
        }
    }
    return {};
}

export function parseBangComZip(html: string): string | undefined {
    const url = /"(https?:\/\/photos\.[^/]+\/[^"]*\.zip[^"]+)"/i.exec(html)?.[1];
    return url ? unescapeHtml(url) : undefined;
}

export function parseBangComFiles(html: string): BangComVideoFile[] {
    const raw = /data-videoplayer-video-value="([^"]+)/i.exec(html)?.[1];
    if (!raw) return [];
    let data: { files?: Array<{ url?: unknown }> };
    try {
        data = schema.read(
            schema.parse(unescapeHtml(raw)),
            schema.object({
                files: schema.optional(schema.array(schema.object({ url: schema.optional(schema.unknown) }))),
            }),
        );
    } catch {
        return [];
    }
    const out: BangComVideoFile[] = [];
    for (const f of data.files ?? []) {
        if (typeof f.url !== 'string') continue;
        const h = /(\d+)p\.mp4/.exec(f.url)?.[1] ?? /\d+x(\d+)-\d+k\./.exec(f.url)?.[1];
        out.push({ url: f.url, height: h ? Number(h) : -1 });
    }
    return out;
}

export function pickBestBangComFile(files: BangComVideoFile[]): BangComVideoFile | undefined {
    let best: BangComVideoFile | undefined;
    for (const f of files) {
        if (!best || f.height > best.height) best = f;
    }
    return best;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const host = new URL(ctx.url).host;
    const download = PATTERN_VIDEO_DOWNLOAD.exec(ctx.url);
    const url = download ? `https://${host}/video/${download[1]}` : ctx.url;

    if (PATTERN_SET.test(url)) {
        const set = await fetchWithTimeout(url, { jar: ctx.jar, headers, timeoutMs: 15000 });
        const links = new Set<string>();
        for (const m of (await set.text()).matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
            if (PATTERN_VIDEO.test(m[0])) links.add(m[0]);
        }
        return links.size > 0
            ? { success: true, items: [...links].map((u) => ({ url: u })) }
            : { success: false, error: 'BangComCrawler: no videos in set' };
    }

    const resp = await fetchWithTimeout(url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'BangComCrawler: not found (HTTP 404)' };
    if (/\/tour\/sfw/i.test(new URL(resp.url || url).pathname)) {
        return { success: false, error: 'BangComCrawler: account required to watch this video', auth_required: true };
    }
    const html = await resp.text();
    const referer = resp.url || url;
    const videoObject = parseBangComVideoObject(html);
    const slug = /\/video\/[\w-]+\/([a-z0-9-]+)/i.exec(url)?.[1] ?? '';
    const title = videoObject.name ? unescapeHtml(videoObject.name).trim() : slug.replace(/-/g, ' ').trim();

    const items: CrawlItem[] = [];
    if (videoObject.contentUrl) {
        items.push({ url: videoObject.contentUrl, name: `${title} - preview.mp4`, referer });
    }
    const zip = parseBangComZip(html);
    if (zip) items.push({ url: zip, name: `${title}.zip`, referer });
    const best = pickBestBangComFile(parseBangComFiles(html));
    if (best) items.push({ url: best.url, name: `${title}.mp4`, referer });

    if (items.length === 0) return { success: false, error: 'BangComCrawler: no items found' };
    return { success: true, title, items };
}
