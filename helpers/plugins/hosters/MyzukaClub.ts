/**
 * MyzukaClub resolver (5 domains: myzuka.club, myzuka.ru, myzuka.org, myzuka.fm, myzuka.me).
 * Port of JDownloader's hoster/MyzukaClub.java:
 * Extracts `/Song/Play/<id>` or `/Song/Download/<id>` audio stream URL.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseMyzukaAudioUrl(html: string, baseUrl: string): string | null {
    for (const re of [
        /data-url=["']([^"']*\/Song\/Play\/[^"']+)["']/i,
        /href=["']([^"']*\/Song\/Download\/[^"']+)["']/i,
        /href=["'](https?:\/\/[^"']+\.mp3(?:\?[^"']*)?)["']/i,
    ]) {
        const m = re.exec(html);
        if (m) {
            try {
                return new URL(unescapeHtml(m[1]), baseUrl).toString();
            } catch {
                // next
            }
        }
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'MyzukaClub: track not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MyzukaClub: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const audioUrl = parseMyzukaAudioUrl(html, pageUrl);
    if (!audioUrl) {
        return { success: false, error: 'MyzukaClub: audio stream URL not found' };
    }

    return {
        success: true,
        url: audioUrl,
        name: extractPageTitle(html),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
