import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

interface Manifest {
    hlsclear?: unknown;
    hlsfairplayhd?: unknown;
    hlsfairplay?: unknown;
}

export function cleanupTvnowShowTitle(showname: string): string {
    return showname.replace(/-\d+$/, '');
}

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

export function parseTvnowUrlPart(url: string): string | null {
    const m = /https?:\/\/[^/]+\/[^/]+\/([^/]*?)\/(?:([^/]+)\/)?(.+)/.exec(url);
    if (!m) return null;
    return `${cleanupTvnowShowTitle(required(m[1]))}/${cleanupTvnowEpisodeTitle(required(m[3]))}`;
}

export function parseTvnowManifest(json: string): string | null {
    let manifest: Manifest | undefined;
    try {
        manifest = schema.read(
            schema.parse(json),
            schema.object({
                manifest: schema.optional(
                    schema.object({
                        hlsclear: schema.optional(schema.unknown),
                        hlsfairplayhd: schema.optional(schema.unknown),
                        hlsfairplay: schema.optional(schema.unknown),
                    }),
                ),
            }),
        ).manifest;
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
