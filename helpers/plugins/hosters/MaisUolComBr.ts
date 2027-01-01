import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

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
    const item = schema.tryRead(
        json,
        schema.object({
            item: schema.object({
                audioUrl: schema.optional(schema.unknown),
                formats: schema.optional(schema.unknown),
            }),
        }),
    )?.item;
    if (!item) return null;

    const audio = normalizeUrl(item.audioUrl);
    if (audio) return audio;

    const formats = item.formats;
    if (Array.isArray(formats)) {
        for (const format of schema.validItems(formats, schema.object({ id: schema.number, url: schema.text }))) {
            if (format.id === 9 || format.id === 2) {
                const url = normalizeUrl(format.url);
                if (url) return url;
            }
        }
        return null;
    }
    const hls = schema.tryRead(formats, schema.object({ HLS: schema.object({ url: schema.text }) }))?.HLS;
    return normalizeUrl(hls?.url);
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
        data = schema.parse(await resp.text());
    } catch {
        return { success: false, error: 'MaisUolComBr: invalid player API JSON' };
    }

    const url = pickMaisUolMedia(data);
    if (!url) {
        return { success: false, error: 'MaisUolComBr: no HLS/download URL in player data' };
    }

    const title = schema.read(
        data,
        schema.object({ item: schema.optional(schema.object({ title: schema.optional(schema.unknown) })) }),
    ).item?.title;
    return compact({
        success: true,
        url,
        name: typeof title === 'string' ? title : undefined,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    });
}
