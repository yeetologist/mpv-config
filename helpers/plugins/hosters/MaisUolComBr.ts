/**
 * MaisUolComBr resolver (mais.uol.com.br).
 * Port of JDownloader's hoster/MaisUolComBr.java:67-171: resolve the mediaId from the
 * page/URL, then read item.formats.HLS.url from /apiuol/v4/player/data/<mediaId>.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

interface MaisUolFormat {
    id?: number | string;
    url?: unknown;
}

interface MaisUolItem {
    audioUrl?: unknown;
    formats?: unknown;
}

function normalizeUrl(value: unknown): string | null {
    if (typeof value !== 'string' || !value) return null;
    if (value.startsWith('//')) return `https:${value}`;
    return /^https?:\/\//i.test(value) ? value : null;
}

export function extractMaisUolMediaId(url: string): string | null {
    return (
        /player\.mais\.uol\.com\.br\/\?mediaId=(\d+)/.exec(url)?.[1] ??
        /mais\.uol\.com\.br\/view\/(\d+)(?:[?#]|$)/.exec(url)?.[1] ??
        null
    );
}

export function pickMaisUolMedia(json: unknown): string | null {
    const item = (json as { item?: MaisUolItem } | null)?.item;
    if (!item) return null;

    const audio = normalizeUrl(item.audioUrl);
    if (audio) return audio;

    const formats = item.formats;
    if (Array.isArray(formats)) {
        /* Old API: format ids 9 and 2 carry the downloadable URL. */
        for (const format of formats as MaisUolFormat[]) {
            if (format.id === 9 || format.id === 2) {
                const url = normalizeUrl(format.url);
                if (url) return url;
            }
        }
        return null;
    }
    if (formats && typeof formats === 'object') {
        const hls = (formats as { HLS?: MaisUolFormat }).HLS;
        return normalizeUrl(hls?.url);
    }
    return null;
}

async function resolveMediaId(ctx: PluginContext, headers: Record<string, string>): Promise<string | null> {
    const direct = extractMaisUolMediaId(ctx.url);
    if (direct) return direct;

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) return null;
    const html = await resp.text();
    if (/> M&iacute;dia n&atilde;o encontrada|class="msg alert"/.test(html)) return null;

    const fromHtml = /name="mediaId" value="(\d+)"/.exec(html)?.[1] ?? /mediaId=(\d+)"/.exec(html)?.[1];
    if (fromHtml) return fromHtml;
    return /.*\/(\d+)$/.exec(resp.url || ctx.url)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' };
    const mediaId = await resolveMediaId(ctx, headers);
    if (!mediaId) {
        return { success: false, error: 'MaisUolComBr: media id not found (video offline?)' };
    }

    const apiUrl = `https://api.mais.uol.com.br/apiuol/v4/player/data/${mediaId}`;
    const resp = await fetchWithTimeout(apiUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'MaisUolComBr: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MaisUolComBr: player API HTTP ${resp.status}` };
    }

    let data: unknown;
    try {
        data = JSON.parse(await resp.text());
    } catch {
        return { success: false, error: 'MaisUolComBr: invalid player API JSON' };
    }

    const url = pickMaisUolMedia(data);
    if (!url) {
        return { success: false, error: 'MaisUolComBr: no HLS/download URL in player data' };
    }

    const title = (data as { item?: { title?: unknown } }).item?.title;
    return {
        success: true,
        url,
        name: typeof title === 'string' ? title : undefined,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
