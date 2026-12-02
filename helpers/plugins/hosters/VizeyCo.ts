/**
 * VizeyCo resolver (vizey.co).
 * Port of JDownloader's hoster/VizeyCo.java:115-135: the embed page is not parsed; the
 * plugin calls /api/videos/public?id=<fid>&noCount=true and uses video.url.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'https://vizey.co';

export function extractVizeyFid(url: string): string | null {
    return /\/e\/([A-Za-z0-9]{10,})/.exec(url)?.[1] ?? null;
}

export interface VizeyApi {
    success: boolean;
    url?: string;
    name?: string;
}

/** JD-SYNC: VizeyCo.java:126-133 */
export function parseVizeyApi(json: string): VizeyApi {
    try {
        const parsed = JSON.parse(json) as {
            success?: unknown;
            video?: { url?: unknown; filename?: unknown };
        };
        const url = parsed.video?.url;
        if (parsed.success === false || typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
            return { success: false };
        }
        const filename = parsed.video?.filename;
        return {
            success: true,
            url,
            name: typeof filename === 'string' && filename ? filename : undefined,
        };
    } catch {
        return { success: false };
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVizeyFid(ctx.url);
    if (!fid) return { success: false, error: 'VizeyCo: video id not found in URL' };

    const api = `${ORIGIN}/api/videos/public?id=${encodeURIComponent(fid)}&noCount=true`;
    const resp = await fetchWithTimeout(api, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'VizeyCo: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `VizeyCo: HTTP ${resp.status}` };

    const parsed = parseVizeyApi(await resp.text());
    if (!parsed.success || !parsed.url) return { success: false, error: 'VizeyCo: video not found in API response' };

    return { success: true, url: parsed.url, name: parsed.name, referer: ctx.url, headers: { Referer: ctx.url } };
}
