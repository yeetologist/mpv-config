/**
 * HoodAmateursCom resolver (hoodamateurs.com/<id>/<slug>/).
 * Port of JDownloader's hoster/HoodAmateursCom.java: the page only carries the id; the stream is the plain
 * http:// <file> of /misc/nuevo/config.php?id=<id> (Java lines 89-90).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractHoodConfigFile(xml: string): string | undefined {
    return /<file>(?:<!\[CDATA\[)?(http:\/\/[^<>"]*?)(?:\]\]>)?<\/file>/.exec(xml)?.[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /^https?:\/\/(?:www\.)?hoodamateurs\.com\/(\d+)\//i.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'HoodAmateursCom: video id not found in URL' };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'HoodAmateursCom: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `HoodAmateursCom: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    await page.text();

    const cfg = await fetchWithTimeout(new URL(`/misc/nuevo/config.php?id=${fid}`, pageUrl).toString(), {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: pageUrl },
        timeoutMs: 15000,
    });
    const url = extractHoodConfigFile(await cfg.text());
    if (!url) return { success: false, error: 'HoodAmateursCom: <file> not found in config' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
