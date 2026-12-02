/**
 * PlaymateTo resolver (playmate.to).
 * Port of JDownloader's hoster/PlaymateTo.java:150-173: POST {"c":fid,"d":"web"} to /api/s
 * and use the `sx` HLS master URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractPlaymateFid(url: string): string | null {
    return /\/watch\/([A-Za-z0-9]+)/i.exec(url)?.[1] ?? null;
}

export function parsePlaymateSx(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { sx?: unknown };
        return typeof parsed.sx === 'string' && parsed.sx ? parsed.sx : null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractPlaymateFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'PlaymateTo: filecode not found in URL' };
    }

    const origin = `https://${new URL(ctx.url).hostname}`;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const meta = await fetchWithTimeout(`${origin}/api/video-meta?filecode=${encodeURIComponent(fid)}`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (meta.status === 404) {
        return { success: false, error: 'PlaymateTo: video not found (HTTP 404)' };
    }
    if (!meta.ok) {
        return { success: false, error: `PlaymateTo: video-meta HTTP ${meta.status}` };
    }
    const metaText = await meta.text();
    if (/"success"\s*:\s*false/.test(metaText)) {
        return { success: false, error: 'PlaymateTo: video not found' };
    }

    const referer = `${origin}/watch/${fid}`;
    const resolveResp = await fetchWithTimeout(`${origin}/api/s`, {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            ...headers,
            'Content-Type': 'application/json',
            Origin: origin,
            Referer: referer,
        },
        body: JSON.stringify({ c: fid, d: 'web' }),
        timeoutMs: 15000,
    });
    if (!resolveResp.ok) {
        return { success: false, error: `PlaymateTo: api/s HTTP ${resolveResp.status}` };
    }

    const url = parsePlaymateSx(await resolveResp.text());
    if (!url) {
        return { success: false, error: 'PlaymateTo: sx missing from api/s response' };
    }

    return { success: true, url, name: `${fid}.mp4`, referer, headers: { Referer: referer } };
}
