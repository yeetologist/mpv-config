/**
 * StreamupWs resolver (streamup.ws, streamup.cc, strmup.to).
 * Port of JDownloader's hoster/StreamupWs.java:117-166:
 * 1. `streaming_url: "<master>"` is inlined on some watch pages
 * 2. otherwise GET /ajax/stream?filecode=<fid> and read the JSON `streaming_url`
 * JD-SYNC: hoster/StreamupWs.java:117-166
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractStreamupFid(url: string): string | null {
    return /(?:^|\/v\/|\/)([A-Za-z0-9]{13})(?:[?#/]|$)/.exec(url)?.[1] ?? null;
}

/** Handles both the inline `streaming_url: "..."` and the JSON `"streaming_url":"..."` shape. */
export function parseStreamupStreamingUrl(text: string): string | null {
    const inline = /streaming_url\s*:\s*"(https?:\/\/[^"]+)"/.exec(text)?.[1];
    if (inline) return inline;
    try {
        const parsed = JSON.parse(text) as { streaming_url?: unknown };
        return typeof parsed.streaming_url === 'string' && parsed.streaming_url ? parsed.streaming_url : null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractStreamupFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'StreamupWs: filecode not found in URL' };
    }

    const host = new URL(ctx.url).hostname;
    const watchUrl = `https://${host}/${fid}`;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `https://${host}/v/${fid}` };
    const resp = await fetchWithTimeout(watchUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'StreamupWs: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `StreamupWs: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || watchUrl;
    const html = await resp.text();
    if (html.length <= 100) {
        return { success: false, error: 'StreamupWs: blank page (invalid filecode)' };
    }

    let url = parseStreamupStreamingUrl(html);
    if (!url) {
        const ajaxResp = await fetchWithTimeout(`https://${host}/ajax/stream?filecode=${fid}`, {
            jar: ctx.jar,
            headers: { ...headers, Referer: pageUrl },
            timeoutMs: 15000,
        });
        if (ajaxResp.ok) {
            url = parseStreamupStreamingUrl(await ajaxResp.text());
        }
    }
    if (!url) {
        return { success: false, error: 'StreamupWs: streaming_url missing on page and ajax/stream' };
    }

    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl, Origin: `https://${host}` } };
}
