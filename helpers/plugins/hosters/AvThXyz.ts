import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../hls_master.ts';

export function extractAvThXyzSource(json: string): string | undefined {
    try {
        const source = schema.read(
            schema.parse(json),
            schema.object({ videoSource: schema.optional(schema.unknown) }),
        ).videoSource;
        return typeof source === 'string' && source.length > 0 ? source : undefined;
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = new URL(ctx.url);
    const fid = /\/video\/([a-f0-9]{32})/i.exec(url.pathname)?.[1];
    if (!fid) return { success: false, error: 'AvThXyz: unsupported URL' };
    const resp = await fetchWithTimeout(`https://${url.host}/player/index.php?data=${fid}&do=getVideo`, {
        jar: ctx.jar,
        method: 'POST',
        body: `hash=${fid}`,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: `https://www.${url.host.replace(/^www\./, '')}/`,
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'AvThXyz: video not found (HTTP 404)' };
    const body = await resp.text();
    if (!body.startsWith('{')) return { success: false, error: 'AvThXyz: video offline' };
    const masterUrl = extractAvThXyzSource(body);
    if (!masterUrl) return { success: false, error: 'AvThXyz: videoSource not found' };

    const master = await fetchWithTimeout(masterUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: ctx.url, Accept: '*/*' },
        timeoutMs: 15000,
    });
    const best = pickBestHlsVariant(parseHlsMaster(await master.text(), master.url || masterUrl));
    if (!best) return { success: false, error: 'AvThXyz: no HLS variants found' };
    return { success: true, url: best.url, name: `${fid}.mp4`, referer: ctx.url, headers: { Referer: ctx.url } };
}
