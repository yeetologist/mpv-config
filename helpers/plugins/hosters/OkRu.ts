import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const QUALITY_RANK: Record<string, number> = {
    ultra: 2160,
    quad: 1440,
    full: 1080,
    hd: 720,
    sd: 480,
    low: 360,
    lowest: 240,
    mobile: 144,
};

export function parseOkRuHtml(html: string): { url: string; title?: string } | null {
    const optM = /data-module="OKVideo"[^>]*data-options="([^"]+)"/i.exec(html);
    if (!optM) return null;
    try {
        const opts = schema.read(
            schema.parse(unescapeHtml(required(optM[1]))),
            schema.object({
                flashvars: schema.optional(
                    schema.object({
                        metadata: schema.optional(schema.text),
                        metadataUrl: schema.optional(schema.text),
                    }),
                ),
            }),
        );
        const metaStr = opts.flashvars?.metadata;
        if (!metaStr) return null;
        const meta = schema.read(
            schema.parse(metaStr),
            schema.object({
                movie: schema.optional(schema.object({ title: schema.optional(schema.text) })),
                videos: schema.optional(
                    schema.array(
                        schema.object({ name: schema.optional(schema.text), url: schema.optional(schema.text) }),
                    ),
                ),
                hlsManifestUrl: schema.optional(schema.text),
                hlsMasterPlaylistUrl: schema.optional(schema.text),
            }),
        );
        const title = meta.movie?.title;
        const videos = (meta.videos ?? []).filter((v) => v.url);
        if (videos.length > 0) {
            videos.sort(
                (a, b) =>
                    (QUALITY_RANK[b.name?.toLowerCase() ?? ''] ?? 0) - (QUALITY_RANK[a.name?.toLowerCase() ?? ''] ?? 0),
            );
            const best = videos[0];
            if (best?.url) return compact({ url: best.url, title });
        }
        const hls = meta.hlsMasterPlaylistUrl || meta.hlsManifestUrl;
        if (hls) return compact({ url: hls, title });
    } catch {
        return null;
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const idM = /\/(?:video|videoembed|web-api\/video\/moviePlayer|live)\/(\d+(?:-\d+)?)/i.exec(ctx.url);
    const targetUrl = idM ? `https://ok.ru/videoembed/${idM[1]}` : ctx.url;

    const resp = await fetchWithTimeout(targetUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: 'https://ok.ru/' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'OkRu: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `OkRu: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const parsed = parseOkRuHtml(html);
    if (!parsed) {
        return { success: false, error: 'OkRu: no video sources found (geo-blocked, deleted, or login required)' };
    }

    return compact({
        success: true,
        url: parsed.url,
        name: parsed.title || extractPageTitle(html),
        referer: 'https://ok.ru/',
        headers: { Referer: 'https://ok.ru/' },
    });
}
