/**
 * OkRu resolver (ok.ru).
 * Port of JDownloader's hoster/OkRu.java:
 * Parses `data-module="OKVideo" data-options="..."` metadata JSON -> picks highest quality MP4 or HLS master.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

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
        const opts = JSON.parse(unescapeHtml(optM[1])) as {
            flashvars?: { metadata?: string; metadataUrl?: string };
        };
        const metaStr = opts.flashvars?.metadata;
        if (!metaStr) return null;
        const meta = JSON.parse(metaStr) as {
            movie?: { title?: string };
            videos?: Array<{ name?: string; url?: string }>;
            hlsManifestUrl?: string;
            hlsMasterPlaylistUrl?: string;
        };
        const title = meta.movie?.title;
        const videos = (meta.videos ?? []).filter((v) => v.url);
        if (videos.length > 0) {
            videos.sort(
                (a, b) =>
                    (QUALITY_RANK[b.name?.toLowerCase() ?? ''] ?? 0) - (QUALITY_RANK[a.name?.toLowerCase() ?? ''] ?? 0),
            );
            if (videos[0].url) return { url: videos[0].url, title };
        }
        const hls = meta.hlsMasterPlaylistUrl || meta.hlsManifestUrl;
        if (hls) return { url: hls, title };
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

    return {
        success: true,
        url: parsed.url,
        name: parsed.title || extractPageTitle(html),
        referer: 'https://ok.ru/',
        headers: { Referer: 'https://ok.ru/' },
    };
}
