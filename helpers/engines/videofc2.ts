/**
 * VideoFCTwoCore engine (FC2 Video).
 * Port of JDownloader's hoster/VideoFCTwoCore.java:
 * Queries FC2's `/api/v3/videoplaylist/<id>` endpoint for stream URLs.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { extractPageTitle } from './generic_media.ts';

export function extractFc2Id(rawUrl: string): string | null {
    const m = /\/(?:content|a\/content)\/([A-Za-z0-9]+)/i.exec(rawUrl);
    return m ? m[1] : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = extractFc2Id(ctx.url);
    if (!id) {
        return { success: false, error: `${ctx.entry.id}: invalid FC2 video URL` };
    }

    const origin = (() => {
        try {
            return new URL(ctx.url).origin;
        } catch {
            return `https://${ctx.host}`;
        }
    })();

    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: ctx.url,
    };

    const pageResp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const html = pageResp.ok ? await pageResp.text() : '';
    const title = extractPageTitle(html);

    const apiResp = await fetchWithTimeout(`${origin}/api/v3/videoplaylist/${id}?sh=1&fs=0`, {
        jar: ctx.jar,
        headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' },
        timeoutMs: 12000,
    });
    if (!apiResp.ok) {
        return { success: false, error: `${ctx.entry.id}: FC2 playlist API HTTP ${apiResp.status}` };
    }

    try {
        const json = (await apiResp.json()) as {
            playlist?: { hq?: string; nq?: string; sample?: string };
        };
        const stream = json.playlist?.hq || json.playlist?.nq || json.playlist?.sample;
        if (stream) {
            return {
                success: true,
                url: new URL(stream, origin).toString(),
                name: title || id,
                referer: ctx.url,
                headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: ctx.url } : { Referer: ctx.url },
            };
        }
    } catch {
        // invalid json
    }

    return { success: false, error: `${ctx.entry.id}: no playable FC2 stream found (may require login cookies)` };
}
