/**
 * PornktuBe resolver (pornktube.* / pornktu.be, /view/<id>/ and /vid/<id>/).
 * Port of JDownloader's hoster/PornktuBe.java: every link is requested from best.<main domain> (getWorkingDomain),
 * the highest data-c quality is picked and its vstor.top URL is built from the ';'-separated fields.
 * JD-SYNC hoster/PornktuBe.java:53-61 (dead domains), hoster/PornktuBe.java:94-103 (offline),
 * hoster/PornktuBe.java:106-169 (getDllink), hoster/PornktuBe.java:204-206 (getWorkingDomain)
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { isKvsOfflineHtml, isKvsOfflinePath } from '../../engines/kvs.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD getWorkingDomain(): "best." + the plugin's main host, whatever domain the link was added with. */
const WORKING_HOST = 'best.pornktube.com';
/** JD isOfflineWebsite: owner takedown text. */
const OWNER_REMOVED = />\s*Video removed at request of the owner/;

/** JD getFUID: the numeric id of /vid/<id>/ or /view/<id>/ links. */
export function pornktubeId(url: string): string | undefined {
    return /(?:vid|view)\/(\d+)\//.exec(url)?.[1];
}

/** JD getDllink (useNewHandling branch): the best data-c quality, built into its vstor.top URL. */
export function parsePornktubeVideo(html: string, id: string): string | undefined {
    const server = /data-n="(\w+)"/.exec(html)?.[1];
    if (!server) return undefined;
    const n = Math.trunc(Number.parseInt(id, 10) / 1000) * 1000;
    let best = 0;
    let dllink: string | undefined;
    for (const m of html.matchAll(/data-c="([^"]+)/g)) {
        const parts = unescapeHtml(m[1]).split(';');
        const qualityStr = parts[1];
        const number = parts[4];
        const timestamp = parts[5];
        const key = parts[6];
        if (qualityStr === undefined || number === undefined || timestamp === undefined || key === undefined) {
            return undefined;
        }
        const url = `https://${server}.vstor.top/whpvid/${timestamp}/${key}/${n}/${number}/${number}_${qualityStr}.mp4`;
        const quality = Number.parseInt(qualityStr.replace('p', ''), 10);
        if (quality > best) {
            best = quality;
            dllink = url.replace(/_720p/g, '');
        }
    }
    return dllink;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = pornktubeId(ctx.url);
    if (!id) return { success: false, error: 'PornktuBe: no video id in URL' };
    const u = new URL(ctx.url);
    u.hostname = WORKING_HOST;
    const fetchUrl = u.toString();
    const headers = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
    const resp = await fetchWithTimeout(fetchUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if ([403, 404, 410].includes(resp.status))
        return { success: false, error: `PornktuBe: video offline (HTTP ${resp.status})` };
    if (!resp.ok) return { success: false, error: `PornktuBe: HTTP ${resp.status} ${resp.statusText}` };
    const pageUrl = resp.url || fetchUrl;
    if (isKvsOfflinePath(pageUrl)) return { success: false, error: 'PornktuBe: video offline' };
    const html = await resp.text();
    if (OWNER_REMOVED.test(html) || isKvsOfflineHtml(html))
        return { success: false, error: 'PornktuBe: video offline' };
    const video = parsePornktubeVideo(html, id);
    if (!video) return { success: false, error: 'PornktuBe: no quality data in page (plugin defect)' };
    const outHeaders: Record<string, string> = { Referer: pageUrl };
    if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();
    return { success: true, url: video, name: extractPageTitle(html), referer: pageUrl, headers: outHeaders };
}
