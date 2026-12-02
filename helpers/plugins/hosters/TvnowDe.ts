/**
 * TvnowDe resolver (tvnow.de, rtl-now link types).
 * Port of JDownloader's hoster/TvnowDe.java:628-710 (URL -> show/episode part)
 * and :396-413 (anonymous free path: api.tvnow.de/v3/movies/<part>?fields=manifest
 * -> manifest.hlsfairplayhd, then hlsfairplay, then hlsclear).
 * JD-SYNC: hoster/TvnowDe.java:396-413,628-710
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD cleanupShowTitle: drop the trailing showID. */
export function cleanupTvnowShowTitle(showname: string): string {
    return showname.replace(/-\d+$/, '');
}

/** JD cleanupEpisodeTitle: drop the leading and trailing contentID when that is safe. */
export function cleanupTvnowEpisodeTitle(episodename: string): string {
    let name = episodename.replace(/^episode-\d+-/, '');
    if (
        !/(folge|teil)-\d+$/.test(name) &&
        !/.+\d{4}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(name) &&
        !/.+-[12]\d{3}$/.test(name)
    ) {
        name = name.replace(/-\d+$/, '');
    }
    return name;
}

/** JD getURLPart: /<category>/<show>/[<season>/]<episode> -> "<show>/<episode>". */
export function parseTvnowUrlPart(url: string): string | null {
    const m = /https?:\/\/[^/]+\/[^/]+\/([^/]*?)\/(?:([^/]+)\/)?(.+)/.exec(url);
    if (!m) return null;
    return `${cleanupTvnowShowTitle(m[1])}/${cleanupTvnowEpisodeTitle(m[3])}`;
}

/** JD handleDownload free path: first http HLS manifest field that is set. */
export function parseTvnowManifest(json: string): string | null {
    let manifest: Record<string, unknown> | undefined;
    try {
        manifest = (JSON.parse(json) as { manifest?: Record<string, unknown> }).manifest;
    } catch {
        return null;
    }
    if (!manifest) return null;
    const fairplayHd = manifest.hlsfairplayhd;
    if (typeof fairplayHd === 'string' && fairplayHd.startsWith('http')) return fairplayHd;
    const fairplay = manifest.hlsfairplay;
    if (typeof fairplay === 'string' && fairplay.startsWith('http')) return fairplay;
    return typeof manifest.hlsclear === 'string' && manifest.hlsclear ? manifest.hlsclear : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const urlPart = parseTvnowUrlPart(ctx.url);
    if (!urlPart) {
        return { success: false, error: 'TvnowDe: could not derive show/episode from URL' };
    }

    const headers = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: ctx.url,
    };
    const resp = await fetchWithTimeout(`https://api.tvnow.de/v3/movies/${urlPart}?fields=manifest`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'TvnowDe: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `TvnowDe: HTTP ${resp.status}` };
    }

    const manifest = parseTvnowManifest(await resp.text());
    if (!manifest) {
        return { success: false, error: 'TvnowDe: no cleartext HLS manifest in API response' };
    }

    const url = manifest.replace(/(\??filter=.*?)(&|$)/, '');
    return { success: true, url, referer: ctx.url, headers: { Referer: ctx.url } };
}
