/**
 * MixUploadOrg resolver (mixupload.org, mixupload.com).
 * Port of JDownloader's hoster/MixUploadOrg.java:108-132 (track id extraction) and
 * :158-159 (free stream URL): build /player/play/<trackid>/0/track.mp3 from the page.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractMixuploadTrackId(html: string): string | null {
    for (const re of [
        /id="pl_track(\d+)"/,
        /p\.playTrackId\((\d+)\)/,
        /p\.playTrackIdPart\((\d+)/,
        /var page_id = '(\d+)';/,
    ]) {
        const m = re.exec(html);
        if (m) return m[1];
    }
    return null;
}

export function buildMixuploadPlayUrl(host: string, trackId: string): string {
    return `http://${host}/player/play/${trackId}/0/track.mp3`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 451) {
        return { success: false, error: 'MixUploadOrg: unavailable for legal reasons (HTTP 451)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MixUploadOrg: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    if (/>Page not found<|>Error<|"\/img\/404-img\.png"|"\/img\/forbidden\.png"/.test(html)) {
        return { success: false, error: 'MixUploadOrg: track not found' };
    }

    const trackId = extractMixuploadTrackId(html);
    if (!trackId) {
        return { success: false, error: 'MixUploadOrg: track id not found' };
    }

    const pageUrl = resp.url || ctx.url;
    const host = ctx.entry.mainDomain || new URL(pageUrl).hostname;
    return {
        success: true,
        url: buildMixuploadPlayUrl(host, trackId),
        name: `${trackId}.mp3`,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
