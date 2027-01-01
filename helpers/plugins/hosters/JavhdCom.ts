import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { absoluteUrl, jsonSourceEntries, pickBestJdSource } from '../jd_sources.ts';

export function pickJavhdSource(json: unknown): string | undefined {
    const sources =
        typeof json === 'object' && json !== null
            ? schema.read(json, schema.object({ sources: schema.optional(schema.unknown) })).sources
            : undefined;
    return pickBestJdSource(jsonSourceEntries(sources, 'src'));
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'JavhdCom: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `JavhdCom: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const html = await page.text();

    const id1 = /\/video\/(\d+)/i.exec(pageUrl)?.[1];
    const id2 = /\/id\/(\d+)/i.exec(pageUrl)?.[1];
    const id3 = /player_api\?videoId=(\d+)/.exec(html)?.[1] ?? /(\d+)$/.exec(pageUrl)?.[1];
    if (!id1 && !id2 && !id3) return { success: false, error: 'JavhdCom: video id not found' };
    const api = id3 ?? id1;
    const apiUrl = api
        ? new URL(`/en/player_api?videoId=${api}&is_trailer=1`, pageUrl).toString()
        : new URL(`/en/player/${id2}?is_trailer=1`, pageUrl).toString();

    const res = await fetchWithTimeout(apiUrl, { jar: ctx.jar, headers: { Referer: pageUrl }, timeoutMs: 15000 });
    if (!res.ok) return { success: false, error: `JavhdCom: player API HTTP ${res.status}` };
    const json: unknown = await schema.response(res).catch(() => null);
    const returnedId =
        typeof json === 'object' && json !== null
            ? String(schema.read(json, schema.object({ id: schema.optional(schema.unknown) })).id ?? '')
            : '';
    if (![id1, id2, id3].includes(returnedId)) return { success: false, error: 'JavhdCom: video offline or removed' };

    const raw = pickJavhdSource(json);
    const url = raw ? absoluteUrl(raw, pageUrl) : undefined;
    if (!url) return { success: false, error: 'JavhdCom: no playable stream found' };
    if (url.endsWith('black_cap.mp4')) {
        return { success: false, error: 'JavhdCom: broken video or no trailer available' };
    }
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
