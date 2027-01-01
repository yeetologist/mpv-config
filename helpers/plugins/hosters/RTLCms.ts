import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function extractRtlcmsStreamUrl(html: string): string | null {
    const blobs: string[] = [];
    const cfgM = /data-player-layer-cfg='([^']+)'/i.exec(html);
    if (cfgM) blobs.push(unescapeHtml(required(cfgM[1])));
    const videoinfoM = /var videoinfo\s*=\s*(\{[\s\S]*?\})/i.exec(html);
    if (videoinfoM) blobs.push(required(videoinfoM[1]));
    const jsonM = /"videoinfo"\s*:\s*(\{[\s\S]*?\})/i.exec(html);
    if (jsonM) blobs.push(required(jsonM[1]));
    blobs.push(html);

    for (const blob of blobs) {
        const mp4M = /"mp4url"\s*:\s*"([^"]+)"/i.exec(blob);
        if (mp4M) {
            const raw = unescapeHtml(required(mp4M[1])).replace(/\\\//g, '/');
            if (/^https?:\/\//i.test(raw)) return raw;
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
        return { success: false, error: 'RTLCms: page not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `RTLCms: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const streamUrl = extractRtlcmsStreamUrl(html);
    if (streamUrl) {
        return compact({ success: true, url: streamUrl, name: title, referer: pageUrl });
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return compact({ success: true, url: required(cands[0]).url, name: title, referer: pageUrl });
    }
    return { success: false, error: 'RTLCms: no playable stream found' };
}
