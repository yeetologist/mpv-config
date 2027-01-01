import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const topicSchema = schema.object({
    title: schema.optional(schema.text),
    fancy_title: schema.optional(schema.text),
    post_stream: schema.optional(
        schema.object({
            posts: schema.optional(
                schema.array(
                    schema.object({
                        id: schema.optional(schema.union([schema.text, schema.number])),
                        post_number: schema.optional(schema.number),
                        cooked: schema.optional(schema.text),
                    }),
                ),
            ),
            stream: schema.optional(schema.array(schema.union([schema.text, schema.number]))),
        }),
    ),
});

const VIDEO_EXT_RE = /\.(?:mp4|mkv|wmv|mov|avi|m4v|webm)$/i;

export interface EroScriptsTopicPayload {
    title?: string;
    fancy_title?: string;
    post_stream?: {
        posts?: Array<{ id?: number | string; post_number?: number; cooked?: string }>;
        stream?: Array<number | string>;
    };
}

function collectVideos(cooked: string, referer: string, items: CrawlItem[], seen: Set<string>): void {
    for (const m of cooked.matchAll(/href="([^"]+)"/gi)) {
        const href = required(m[1]);
        if (!/^(?:https?:\/\/|\/)/i.test(href)) continue;
        let abs: string;
        try {
            abs = new URL(href, referer).toString();
        } catch {
            continue;
        }
        const path = abs.split('?')[0] ?? abs;
        if (!VIDEO_EXT_RE.test(path) || seen.has(abs)) continue;
        seen.add(abs);
        items.push({ url: abs, name: decodeURIComponent(path.split('/').pop() ?? ''), referer });
    }
}

export function extractEroScriptsVideoItems(payload: EroScriptsTopicPayload, referer: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const post of payload.post_stream?.posts ?? []) {
        if (post.cooked) collectVideos(post.cooked, referer, items, seen);
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Referer: 'https://discuss.eroscripts.com/',
    };
    const jsonUrl = `${ctx.url
        .replace(/[?#].*$/, '')
        .replace(/\/+$/, '')
        .replace(/\.json$/i, '')}.json`;

    const resp = await fetchWithTimeout(jsonUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'EroScriptsComCrawler: topic not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `EroScriptsComCrawler: HTTP ${resp.status}` };
    }
    const payload = schema.read(await schema.response(resp), topicSchema);
    const items = extractEroScriptsVideoItems(payload, ctx.url);
    const seen = new Set(items.map((i) => i.url));

    const topicId = /\/t\/(?:[\w-]+\/)?(\d+)/.exec(ctx.url)?.[1];
    const stream = payload.post_stream?.stream ?? [];
    const loaded = new Set((payload.post_stream?.posts ?? []).map((p) => String(p.id)));
    const missing = stream.map(String).filter((id) => !loaded.has(id));
    if (topicId && missing.length > 0) {
        const BATCH = 20;
        for (let i = 0; i < missing.length; i += BATCH) {
            const chunk = missing.slice(i, i + BATCH);
            if (chunk.length === 0) break;
            const query = chunk.map((id) => `post_ids[]=${encodeURIComponent(id)}`).join('&');
            const pageResp = await fetchWithTimeout(`https://discuss.eroscripts.com/t/${topicId}/posts.json?${query}`, {
                jar: ctx.jar,
                headers,
                timeoutMs: 15000,
            });
            if (!pageResp.ok) break;
            const pagePayload = schema.read(await schema.response(pageResp), topicSchema);
            for (const item of extractEroScriptsVideoItems(pagePayload, ctx.url)) {
                if (seen.has(item.url)) continue;
                seen.add(item.url);
                items.push(item);
            }
        }
    }

    if (items.length === 0) {
        return { success: false, error: 'EroScriptsComCrawler: no video links in topic' };
    }
    const title = payload.title || payload.fancy_title || 'EroScripts topic';
    return { success: true, title, items };
}
