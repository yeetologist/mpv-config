/**
 * Tube8Com resolver (tube8.com/porn-video/<id>/). Port of JDownloader's hoster/Tube8Com.java: the page's
 * mediaDefinition list is followed through two JSON endpoints to an HLS master, and the best-bandwidth variant is used.
 */
// JD-SYNC: hoster/Tube8Com.java:120-215

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../hls_master.ts';
import { parseLooseJson } from '../loose_json.ts';

export interface Tube8Quality {
    height?: unknown;
    quality?: unknown;
    videoUrl?: unknown;
}

/** JD getBestQualityMap(): the first entry is the fallback, later entries win only with a larger height. */
export function pickTube8Quality(list: Tube8Quality[]): Tube8Quality | undefined {
    let heightMax = 0;
    let result: Tube8Quality | undefined;
    for (const q of list) {
        let height = typeof q.height === 'number' ? q.height : undefined;
        if (height === undefined && typeof q.quality === 'string' && /^\d+$/.test(q.quality)) {
            height = Number(q.quality);
        }
        if (!result) {
            result = q;
        } else if (height !== undefined && height > heightMax) {
            heightMax = height;
            result = q;
        }
    }
    return result;
}

export function tube8MediaDefinition(html: string): Tube8Quality[] | undefined {
    const raw = /"?mediaDefinition"?\s*:\s*(\[[^\]]+\])/.exec(html)?.[1];
    const list = raw ? parseLooseJson(raw) : undefined;
    return Array.isArray(list) ? (list as Tube8Quality[]) : undefined;
}

function absolute(value: unknown, base: string): string | undefined {
    if (typeof value !== 'string' || !value) return undefined;
    try {
        return new URL(value, base).toString();
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /(\d+)\/?$/.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'Tube8Com: unrecognised URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const notFound = { success: false, error: 'Tube8Com: video not found' };
    const pageUrl = `https://www.tube8.com/porn-video/${fid}/`;

    let resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'Tube8Com: video not found (HTTP 404)' };
    let finalUrl = resp.url || pageUrl;
    let html = await resp.text();
    if (!finalUrl.includes(fid) || html.length <= 100) return notFound;
    if (/class="enter-btn"/.test(html)) {
        resp = await fetchWithTimeout(ctx.url, {
            method: 'POST',
            body: 'processdisclaimer=',
            jar: ctx.jar,
            headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
            timeoutMs: 15000,
        });
        finalUrl = resp.url || pageUrl;
        html = await resp.text();
    }
    if (/class="video-removed-div"/.test(html)) return notFound;
    if (/class="geo-blocked-container"/.test(html)) return { success: false, error: 'Tube8Com: geo-blocked' };

    const first = tube8MediaDefinition(html);
    const best = first ? pickTube8Quality(first) : undefined;
    const qualityUrl = absolute(best?.videoUrl, finalUrl);
    if (!qualityUrl) return { success: false, error: 'Tube8Com: mediaDefinition not found' };

    const qResp = await fetchWithTimeout(qualityUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const list2 = parseLooseJson(await qResp.text());
    const best2 = Array.isArray(list2) ? pickTube8Quality(list2 as Tube8Quality[]) : undefined;
    const master = absolute(best2?.videoUrl, finalUrl);
    if (!master) return { success: false, error: 'Tube8Com: HLS master not found' };

    const mResp = await fetchWithTimeout(master, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const variant = pickBestHlsVariant(parseHlsMaster(await mResp.text(), mResp.url || master));
    return { success: true, url: variant?.url ?? master, referer: finalUrl, headers: { Referer: finalUrl } };
}
