import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export interface BrightcovePageConfig {
    accountId: string;
    videoId: string;
    policyKey: string;
}

export function parseBrightcovePageConfig(html: string): BrightcovePageConfig | null {
    const accountId =
        /data-account=["'](\d+)["']/.exec(html)?.[1] ??
        /"accountId"\s*:\s*"?(\d+)/.exec(html)?.[1] ??
        /accountId\s*[:=]\s*['"]?(\d+)/.exec(html)?.[1] ??
        null;
    const videoId =
        /data-video-id=["'](\d+)["']/.exec(html)?.[1] ??
        /"videoId"\s*:\s*"?(\d+)/.exec(html)?.[1] ??
        /videoId\s*[:=]\s*['"]?(\d+)/.exec(html)?.[1] ??
        null;
    const policyKey =
        /data-policy-key=["']([A-Za-z0-9._-]+)["']/.exec(html)?.[1] ??
        /"policyKey"\s*:\s*"([A-Za-z0-9._-]+)"/.exec(html)?.[1] ??
        /policyKey\s*[:=]\s*['"]([A-Za-z0-9._-]+)['"]/.exec(html)?.[1] ??
        null;
    if (!accountId || !videoId || !policyKey) return null;
    return { accountId, videoId, policyKey };
}

interface BrightcoveSource {
    src?: unknown;
    type?: unknown;
    container?: unknown;
    avg_bitrate?: unknown;
    bitrate?: unknown;
}

export function pickBrightcoveHttpSource(json: string): string | null {
    let sources: BrightcoveSource[];
    try {
        sources =
            schema.read(
                schema.parse(json),
                schema.object({
                    sources: schema.optional(
                        schema.array(
                            schema.object({
                                src: schema.optional(schema.unknown),
                                type: schema.optional(schema.unknown),
                                container: schema.optional(schema.unknown),
                                avg_bitrate: schema.optional(schema.unknown),
                                bitrate: schema.optional(schema.unknown),
                            }),
                        ),
                    ),
                }),
            ).sources ?? [];
    } catch {
        return null;
    }
    const http = sources.filter((s) => {
        if (typeof s.src !== 'string' || !/^https?:\/\//i.test(s.src)) return false;
        if (/\.m3u8|\.mpd/i.test(s.src)) return false;
        return s.container === 'MP4' || /mp4/i.test(String(s.type)) || /\.mp4/i.test(s.src);
    });
    if (http.length === 0) return null;
    http.sort((a, b) => Number(b.avg_bitrate ?? b.bitrate ?? 0) - Number(a.avg_bitrate ?? a.bitrate ?? 0));
    const src = required(http[0]).src;
    return typeof src === 'string' ? src : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'SternDe: page not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `SternDe: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const config = parseBrightcovePageConfig(await resp.text());
    if (!config) {
        return { success: false, error: 'SternDe: no Brightcove video on page' };
    }

    const apiUrl = `https://edge.api.brightcove.com/playback/v1/accounts/${config.accountId}/videos/${config.videoId}`;
    const apiResp = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: {
            ...headers,
            Accept: `application/json;pk=${config.policyKey}`,
            Origin: new URL(pageUrl).origin,
            Referer: pageUrl,
        },
        timeoutMs: 15000,
    });
    if (!apiResp.ok) {
        return { success: false, error: `SternDe: Brightcove playback HTTP ${apiResp.status}` };
    }

    const url = pickBrightcoveHttpSource(await apiResp.text());
    if (!url) {
        return { success: false, error: 'SternDe: no HTTP source in Brightcove playback response' };
    }
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
