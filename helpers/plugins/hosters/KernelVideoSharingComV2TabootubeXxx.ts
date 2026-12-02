/**
 * KernelVideoSharingComV2TabootubeXxx resolver (tabootube.xxx).
 * Port of JDownloader's getDllink() override: the stream is the LAST `class="download-link" data-href` on the page
 * (listed best last). No flashvars are read; a page without that link is an error in JD too.
 * JD-SYNC hoster/KernelVideoSharingComV2TabootubeXxx.java:77-95
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractTabootubeDownloadUrl(html: string): string | undefined {
    const links = [...html.matchAll(/class="download-link" data-href="(https?:\/\/[^"]+)/g)].map((m) => m[1] ?? '');
    return links[links.length - 1] || undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404 || resp.status === 410) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    // JD isOfflineWebsite: a page without any /embed/ reference (e.g. /categories/) is not a video
    if (!/\/embed\//i.test(pageUrl) && !/\/embed\/\d+/.test(html)) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    const dllink = extractTabootubeDownloadUrl(html);
    if (!dllink) return { success: false, error: `${ctx.entry.id}: download-link not found` };
    return { success: true, url: dllink, referer: pageUrl, headers: { Referer: pageUrl } };
}
