import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export function pickUpskirtSource(json: string): string | undefined {
    let data: unknown;
    try {
        data = schema.parse(json);
    } catch {
        return undefined;
    }
    const list = schema.read(data, schema.nullable(schema.object({ mp4: schema.optional(schema.unknown) })))?.mp4;
    if (!Array.isArray(list)) return undefined;
    let bestUrl: string | undefined;
    let bestQuality = -1;
    for (const entry of schema.read(
        list,
        schema.array(schema.object({ src: schema.optional(schema.unknown), title: schema.optional(schema.unknown) })),
    )) {
        const url = typeof entry?.src === 'string' ? entry.src : undefined;
        if (!url) continue;
        const title = typeof entry.title === 'string' ? entry.title : '';
        const q = /(\d+)p/.exec(title)?.[1] ?? /\/(\d+)p\.mp4/.exec(url)?.[1];
        if (q === undefined) {
            bestUrl ??= url;
            continue;
        }
        if (Number(q) > bestQuality) {
            bestQuality = Number(q);
            bestUrl = url;
        }
    }
    return bestUrl;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /\/play\/(\d+)/.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'UpskirtTv: unrecognised URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404 || page.status === 410) return { success: false, error: 'UpskirtTv: video not found' };
    const pageUrl = page.url || ctx.url;
    const api = await fetchWithTimeout('https://api.upskirt.tv/hls', {
        method: 'POST',
        body: `id=${fid}`,
        jar: ctx.jar,
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
        timeoutMs: 15000,
    });
    const url = pickUpskirtSource(await api.text());
    if (!url) return { success: false, error: 'UpskirtTv: no stream in HLS list' };
    const slug = /\/play\/\d+\/([a-z0-9-]+)/i.exec(ctx.url)?.[1];
    return compact({
        success: true,
        url,
        name: slug ? `${slug.replace(/-/g, ' ').trim()}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
