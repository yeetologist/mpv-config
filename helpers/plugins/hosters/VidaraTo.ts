/**
 * VidaraTo resolver (vidara.to, vidara.so, vidaraa.cc).
 * Port of JDownloader's hoster/VidaraTo.java:129-157:
 * POST {"device":"web","filecode":<fid>} to /api/stream and use `streaming_url`.
 * JD-SYNC: hoster/VidaraTo.java:129-157
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractVidaraFid(url: string): string | null {
    return /\/[ev]\/([A-Za-z0-9]{12,})/.exec(url)?.[1] ?? null;
}

export function parseVidaraStream(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { streaming_url?: unknown };
        return typeof parsed.streaming_url === 'string' && parsed.streaming_url ? parsed.streaming_url : null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVidaraFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'VidaraTo: filecode not found in URL' };
    }

    const origin = new URL(ctx.url).origin;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(`${origin}/api/stream`, {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            ...headers,
            'Content-Type': 'application/json',
            Origin: origin,
            Referer: ctx.url,
        },
        body: JSON.stringify({ device: 'web', filecode: fid }),
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'VidaraTo: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `VidaraTo: api/stream HTTP ${resp.status}` };
    }

    const url = parseVidaraStream(await resp.text());
    if (!url) {
        return { success: false, error: 'VidaraTo: streaming_url missing from api/stream response' };
    }

    return { success: true, url, referer: ctx.url, headers: { Referer: ctx.url } };
}
