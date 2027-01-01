import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export function extractFirestreamFid(url: string): string | null {
    return /\/e\/([A-Za-z0-9]+)/.exec(url)?.[1] ?? null;
}

export function extractFirestreamBlob(html: string): string | null {
    return /<script id="token-blob" type="text\/plain">([^<]*)<\/script>/i.exec(html)?.[1]?.trim() ?? null;
}

export function parseFirestreamResolve(json: string): string | null {
    try {
        const parsed = schema.read(
            schema.parse(json),
            schema.object({ signedVideoUrl: schema.optional(schema.unknown) }),
        );
        if (typeof parsed.signedVideoUrl === 'string' && /^https?:\/\//i.test(parsed.signedVideoUrl)) {
            return parsed.signedVideoUrl;
        }
    } catch {}
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractFirestreamFid(ctx.url);
    if (!fid) return { success: false, error: 'FirestreamTo: video id not found in URL' };

    const embedUrl = `https://firestream.to/e/${fid}`;
    const page = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (page.status === 404) {
        return { success: false, error: 'FirestreamTo: video not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `FirestreamTo: HTTP ${page.status}` };
    }

    const pageUrl = page.url || embedUrl;
    const blob = extractFirestreamBlob(await page.text());
    if (!blob) return { success: false, error: 'FirestreamTo: token-blob not found' };

    const resolveResp = await fetchWithTimeout(`https://firestream.to/api/videos/${encodeURIComponent(fid)}/resolve`, {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Referer: pageUrl,
        },
        body: JSON.stringify({ blob }),
        timeoutMs: 15000,
    });
    if (!resolveResp.ok) {
        return { success: false, error: `FirestreamTo: resolve HTTP ${resolveResp.status}` };
    }

    const signed = parseFirestreamResolve(await resolveResp.text());
    if (!signed) return { success: false, error: 'FirestreamTo: signedVideoUrl missing from resolve response' };
    return { success: true, url: signed, referer: pageUrl, headers: { Referer: pageUrl } };
}
