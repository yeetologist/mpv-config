/**
 * AlphatvGr resolver (alphatv.gr).
 * Port of JDownloader's hoster/AlphatvGr.java: the page itself does not carry the
 * playable URL, so JD calls the PopUpVideo AJAX endpoint and reads the
 * `data-url` attribute (or the `data-plugin-player` JSON `url` key).
 */
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const AJAX_BASE = 'https://www.alphatv.gr/ajax/Isobar.AlphaTv.Components.PopUpVideo.PopUpVideo.PlayMedia/?';

export function parseAlphatvMedia(html: string): string | null {
    const direct = /id="currentvideourl"[^>]*data-url="(https?:\/\/[^"]+)"/i.exec(html);
    if (direct) return direct[1];

    const jsonAttr = /id="currentvideourl"[^>]*data-plugin-k?player="([^"]+)"/i.exec(html);
    if (jsonAttr) {
        const decoded = unescapeHtml(jsonAttr[1]);
        try {
            const parsed = JSON.parse(decoded) as { url?: unknown };
            if (typeof parsed.url === 'string' && /^https?:\/\//i.test(parsed.url)) return parsed.url;
        } catch {
            // Fall through to the loose key match JD also tolerates.
        }
        const urlMatch = /"url"\s*:\s*"([^"]+)"/.exec(decoded);
        if (urlMatch) return urlMatch[1].replace(/\\\//g, '/');
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const params = /(vid=\d+.*?&showId=\d+)/.exec(ctx.url)?.[1];
    const target = params ? `${AJAX_BASE}${params}` : ctx.url;

    const resp = await fetchWithTimeout(target, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'x-requested-with': 'XMLHttpRequest',
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'AlphatvGr: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `AlphatvGr: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const media = parseAlphatvMedia(html);
    if (!media) {
        return { success: false, error: 'AlphatvGr: currentvideourl not found in AJAX response' };
    }
    return { success: true, url: media, referer: ctx.url, headers: { Referer: ctx.url } };
}
