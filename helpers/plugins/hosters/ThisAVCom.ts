/**
 * ThisAVCom resolver (thisav.com/video/<id>/). Port of JDownloader's hoster/ThisAVCom.java: the HD/SD/DASH source (or
 * the packed script's source) is a DASH manifest, and JD downloads the single file named by the manifest's <BaseURL>
 * in the manifest's directory instead of the manifest itself.
 */
// JD-SYNC: hoster/ThisAVCom.java:86-125

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { getPluginSpec, runSpecRegexes } from '../../lib/spec_loader.ts';
import { unpackAllPackers } from '../../lib/unpack.ts';

/** JD: mpdUrl.replaceFirst("/([^/]+)$", "/" + baseUrl) using the manifest's <BaseURL>. */
export function thisavBaseUrlFile(mpdUrl: string, mpdText: string): string | undefined {
    const base = /<BaseURL>([^<>]+)<\//.exec(mpdText)?.[1];
    if (!base) return undefined;
    return mpdUrl.replace(/\/([^/]+)$/, () => `/${base}`);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'ThisAVCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `ThisAVCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const videoId = /\/video\/(\d+)/.exec(ctx.url)?.[1];
    if (videoId && !pageUrl.includes(videoId)) return { success: false, error: 'ThisAVCom: video not found' };

    const html = await resp.text();
    const corpus = [html, ...unpackAllPackers(html)].join('\n');
    const source = runSpecRegexes(corpus, getPluginSpec('hoster', 'ThisAVCom').regexes, pageUrl)[0];
    if (!source) return { success: false, error: 'ThisAVCom: no source found' };
    if (!/\.mpd(?:[?#]|$)/i.test(source)) {
        return { success: true, url: source, referer: pageUrl, headers: { Referer: pageUrl } };
    }

    const mpd = await fetchWithTimeout(source, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl },
        timeoutMs: 15000,
    });
    if (!mpd.ok) return { success: false, error: `ThisAVCom: manifest HTTP ${mpd.status}` };
    const url = thisavBaseUrlFile(source, await mpd.text());
    if (!url) return { success: false, error: 'ThisAVCom: manifest has no BaseURL' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
