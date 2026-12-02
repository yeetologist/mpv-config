/**
 * BurningCamelCom resolver. Port of JDownloader's hoster/BurningCamelCom.java findDirectUrl(): the createPlayer() call
 * gives the media URL plus a token, and JD appends the player query string with that token (lines 133-149).
 */
// JD-SYNC: hoster/BurningCamelCom.java:95-149
import { unescapeHtml } from '../../lib/html.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function findBurningCamelDirectUrl(html: string): string | null {
    const basic = /createPlayer\("(https?:\/\/.*?)","http:\/\/.*?","(.*?)"/.exec(html);
    const found = basic?.[1] ?? /(https?:\/\/burningcamel\.com\/media\/videos\/.*?)('|")/.exec(html)?.[1];
    if (!found) return null;
    let dllink = unescapeHtml(found);
    const token = basic?.[2];
    if (token !== undefined) {
        dllink += `?start=0&id=videoplayer&client=FLASH%20WIN%2010,3,181,26&version=4.2.95&width=662&token=${token}`;
    }
    return dllink;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'BurningCamelCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `BurningCamelCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    if (!/^https?:\/\/(?:[a-z0-9-]+\.)*burningcamel\.com\//i.test(pageUrl)) {
        return { success: false, error: 'BurningCamelCom: redirected away from the site' };
    }
    const url = findBurningCamelDirectUrl(await resp.text());
    if (!url) return { success: false, error: 'BurningCamelCom: no direct video URL found' };
    return { success: true, url: new URL(url, pageUrl).toString(), referer: pageUrl, headers: { Referer: pageUrl } };
}
