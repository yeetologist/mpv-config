import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export function pickPorndoeMp4(payload: unknown): string | undefined {
    const sources = schema.object({ mp4: schema.unknown });
    const player = schema.object({ sources });
    const payloadSchema = schema.object({ payload: schema.object({ player }) });
    const mp4 = schema.tryRead(payload, payloadSchema)?.payload.player.sources.mp4;
    let best: string | undefined;
    let bestHeight = 0;
    const rendition = schema.object({ height: schema.union([schema.number, schema.text]), link: schema.text });
    for (const { height: rawHeight, link } of schema.validItems(mp4, rendition)) {
        if (!link.includes('.mp4')) continue;
        const height = Number(rawHeight);
        if (height > bestHeight) {
            bestHeight = height;
            best = link;
        }
    }
    return best;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const pageUrl = ctx.url.replace('/embed/', '/');
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404 || page.status === 410) return { success: false, error: 'PorndoeCom: video not found' };
    const url = page.url || pageUrl;
    const html = await page.text();
    if (!url.includes('/video/') && !url.includes('/watch/'))
        return { success: false, error: 'PorndoeCom: video not found' };
    if (html.includes('/deleted-scenes/')) return { success: false, error: 'PorndoeCom: video deleted' };
    const videoId = /"id"\s*:\s*"?([^",}\]\s]+)/.exec(html)?.[1];
    if (!videoId) return { success: false, error: 'PorndoeCom: video id not found' };
    const svc = await fetchWithTimeout(`${new URL(url).origin}/service/index?device=desktop&page=video&id=${videoId}`, {
        jar: ctx.jar,
        headers: { ...headers, Accept: 'application/json, text/plain, */*', Referer: url },
        timeoutMs: 15000,
    });
    if (!svc.ok) return { success: false, error: `PorndoeCom: service HTTP ${svc.status}` };
    let payload: unknown;
    try {
        payload = schema.parse(await svc.text());
    } catch {
        payload = undefined;
    }
    const stream = pickPorndoeMp4(payload);
    if (!stream) return { success: false, error: 'PorndoeCom: no mp4 source found' };
    const h1 = /<h1[^>]*>\s*([^<>]+?)\s*<\/h1>/i.exec(html)?.[1];
    return compact({
        success: true,
        url: stream,
        name: h1 ? unescapeHtml(h1).trim() : undefined,
        referer: url,
        headers: { Referer: url },
    });
}
