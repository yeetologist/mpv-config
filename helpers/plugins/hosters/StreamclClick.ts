/**
 * StreamclClick resolver (streamcl.click `/play/<slug>.html`). Port of JDownloader's hoster/StreamclClick.java.
 * JD reads the encrypted HLS master from the `/stream/play` JSON and decrypts it with a key obtained by running the
 * player's obfuscated JavaScript. This port never executes remote page JS: it validates the slug through the same JSON
 * API and then lets a real browser sniff the HLS request (lib/playwright.ts).
 */
// JD-SYNC: hoster/StreamclClick.java:146-192 (play API and stream); 199-286 (decrypt, not ported)

// shortcut: needs playwright and a player that requests the HLS on load; upgrade: derive the decrypt key without running JS

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { sniffMediaUrl } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function streamclSlug(url: string): string | undefined {
    return /\/play\/([A-Za-z0-9]+)\.html/.exec(url)?.[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const slug = streamclSlug(ctx.url);
    if (!slug) return { success: false, error: 'StreamclClick: unrecognised URL' };
    const api = await fetchWithTimeout(`${new URL(ctx.url).origin}/stream/play`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: ctx.url,
        },
        body: `slug=${slug}`,
        timeoutMs: 15000,
    });
    const text = await api.text();
    let title: unknown;
    try {
        title = (JSON.parse(text) as { name?: unknown }).name;
    } catch {
        return { success: false, error: 'StreamclClick: video not found' };
    }
    if (api.status === 404) return { success: false, error: 'StreamclClick: video not found (HTTP 404)' };

    const sniffed = await sniffMediaUrl(ctx.url, { timeoutMs: 15000, referer: ctx.url });
    if (!sniffed.url) {
        return {
            success: false,
            error: `StreamclClick: no HLS stream sniffed${sniffed.error ? ` (${sniffed.error})` : ''}`,
        };
    }
    return {
        success: true,
        url: sniffed.url,
        name: typeof title === 'string' && title ? `${title}.mp4` : undefined,
        referer: sniffed.headers?.Referer || ctx.url,
        headers: sniffed.headers,
    };
}
