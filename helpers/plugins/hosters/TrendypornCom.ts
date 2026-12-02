/**
 * TrendypornCom resolver (trendyporn.com/video/<slug>-<id>.html, /embed/<id>). Port of JDownloader's
 * hoster/TrendypornCom.java: the page's JS `sources` list is scanned for the highest-quality non-HLS entry, and only
 * when that fails does the spec's `<source type=video/mp4>` regex apply.
 */
// JD-SYNC: hoster/TrendypornCom.java:155-204

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec, runSpecRegexes } from '../../lib/spec_loader.ts';
import { parseLooseJson } from '../loose_json.ts';

/** JD quality rules: numeric label, or "<n>p" string; a lone unlabelled entry counts as quality 1; .m3u8 is skipped. */
function pickBestJsonSource(jssource: string, pageUrl: string): string | undefined {
    const list = parseLooseJson(jssource);
    if (!Array.isArray(list)) return undefined;
    let best: string | undefined;
    let bestQuality = 0;
    let quality = 0; // JD keeps the previous entry's value when a label is absent
    for (const entry of list as Record<string, unknown>[]) {
        const label = entry?.label;
        if (typeof label === 'number') {
            quality = label;
        } else if (typeof label === 'string') {
            if (!/^\d+p/.test(label)) continue;
            quality = Number(/(\d+)p/.exec(label)?.[1]);
        } else if (list.length === 1) {
            quality = 1;
        }
        const src = typeof entry?.src === 'string' ? entry.src : undefined;
        if (!src || quality === 0 || src.includes('.m3u8')) continue;
        if (quality > bestQuality) {
            bestQuality = quality;
            best = src;
        }
    }
    if (!best) return undefined;
    try {
        return new URL(best, pageUrl).toString();
    } catch {
        return undefined;
    }
}

export function pickTrendypornSource(html: string, pageUrl: string, regexes: string[] | undefined): string | undefined {
    const jssource = /sources(?:")?\s*:\s*(\[.*?\])/.exec(html)?.[1];
    if (jssource) {
        const best = pickBestJsonSource(jssource, pageUrl);
        if (best) return best;
    }
    return runSpecRegexes(html, regexes, pageUrl)[0];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'TrendypornCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `TrendypornCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const url = pickTrendypornSource(html, pageUrl, getPluginSpec('hoster', 'TrendypornCom').regexes);
    if (!url) return { success: false, error: 'TrendypornCom: no playable source found' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
