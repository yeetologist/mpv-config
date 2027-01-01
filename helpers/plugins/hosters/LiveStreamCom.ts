import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

interface LivestreamEntry {
    type?: unknown;
    data?: {
        id?: unknown;
        caption?: unknown;
        secure_progressive_url?: unknown;
        secure_m3u8_url?: unknown;
    };
}

export function extractLivestreamFid(url: string): string | null {
    return /\/videos\/(\d+)/.exec(url)?.[1] ?? null;
}

export function parseLivestreamConfig(html: string): string | null {
    return /window\.config[\t\n\r ]*=[\t\n\r ]*(\{[\s\S]+?);<\/script>/.exec(html)?.[1] ?? null;
}

export function pickLivestreamEntry(config: unknown, fid: string): { url: string; caption?: string } | null {
    const entries = schema.read(
        config,
        schema.nullable(
            schema.object({
                event: schema.optional(
                    schema.object({ feed: schema.optional(schema.object({ data: schema.optional(schema.unknown) })) }),
                ),
            }),
        ),
    )?.event?.feed?.data;
    if (!Array.isArray(entries)) return null;

    for (const entry of schema.read(
        entries,
        schema.array(
            schema.object({
                type: schema.optional(schema.unknown),
                data: schema.optional(
                    schema.object({
                        id: schema.optional(schema.unknown),
                        caption: schema.optional(schema.unknown),
                        secure_progressive_url: schema.optional(schema.unknown),
                        secure_m3u8_url: schema.optional(schema.unknown),
                    }),
                ),
            }),
        ),
    )) {
        if (entry?.type !== 'video' || String(entry.data?.id ?? '') !== fid) continue;
        const progressive = entry.data?.secure_progressive_url;
        if (typeof progressive === 'string' && progressive && !progressive.includes('unsupported.mp4')) {
            return compact({ url: unescapeHtml(progressive), caption: captionOf(entry) });
        }
        const hls = entry.data?.secure_m3u8_url;
        if (typeof hls === 'string' && hls) {
            return compact({ url: unescapeHtml(hls), caption: captionOf(entry) });
        }
    }
    return null;
}

function captionOf(entry: LivestreamEntry): string | undefined {
    return typeof entry.data?.caption === 'string' ? entry.data.caption : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractLivestreamFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'LiveStreamCom: could not extract video id from URL' };
    }

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'LiveStreamCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `LiveStreamCom: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const configJson = parseLivestreamConfig(html);
    if (!configJson) {
        return { success: false, error: 'LiveStreamCom: window.config JSON not found' };
    }

    let config: unknown;
    try {
        config = schema.parse(configJson);
    } catch {
        return { success: false, error: 'LiveStreamCom: invalid window.config JSON' };
    }

    const media = pickLivestreamEntry(config, fid);
    if (!media) {
        return { success: false, error: 'LiveStreamCom: video entry not found in feed' };
    }

    const pageUrl = resp.url || ctx.url;
    const name = media.caption ? `${fid}_${media.caption}.mp4` : `${fid}.mp4`;
    return {
        success: true,
        url: media.url,
        name,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
