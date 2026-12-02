/**
 * TheyarehugeCom resolver (theyarehuge.com, tryboobs.com). Port of JDownloader's getDllink() and isOfflineWebsite():
 * - the official 720p download link is preferred over the KVS stream (JD-SYNC hoster/TheyarehugeCom.java:93-114)
 * - a request that redirected to another video is offline, the site redirects missing videos (JD-SYNC :116-125)
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { playResult } from '../kvs_shared.ts';

export function extractTheyarehugeDownloadUrl(html: string): string | undefined {
    const raw = /"(https?:\/\/[^"]+\.mp4[^"]*\?download=true[^"]*720p[^"]*)"/.exec(html)?.[1];
    return raw ? unescapeHtml(raw) : undefined;
}

/** JD getURLTitle() `v/<slug>/` must still be part of the final URL after redirects. */
export function isTheyarehugeRedirectedAway(requestUrl: string, finalUrl: string): boolean {
    const title = /^\/(v\/[^/?#]+\/?)/.exec(new URL(requestUrl).pathname)?.[1];
    return title !== undefined && !finalUrl.includes(title);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) return kvsResolve(ctx);
    const pageUrl = resp.url || ctx.url;
    if (isTheyarehugeRedirectedAway(ctx.url, pageUrl)) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    const official = extractTheyarehugeDownloadUrl(await resp.text());
    if (official) return playResult(ctx, official, pageUrl);
    return kvsResolve(ctx);
}
