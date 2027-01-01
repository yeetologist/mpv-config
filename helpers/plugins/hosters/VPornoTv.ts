import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function vpornoTvOffline(xml: string): boolean {
    return /<file>no authorised!<\/file>/i.test(xml);
}

export function extractVPornoTvUrl(xml: string): string | null {
    const m =
        /<mp4>(http.*?)<\/mp4>/i.exec(xml) ??
        /(http:\/\/v\d+\.vmedia\.tv\/videos\/[a-z0-9]+\/[a-z0-9]+\/vporno\/\d+\.flv)/i.exec(xml);
    return m ? unescapeHtml(required(m[1])) : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = /vporno\.tv\/(\d+)/i.exec(ctx.url)?.[1];
    if (!id) return { success: false, error: 'VPornoTv: video id not found in URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const pageHtml = await page.text();
    const apiUrl = `http://api.vporno.tv/playerConfig/?id=${id}`;
    const api = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: page.url || ctx.url },
        timeoutMs: 15000,
    });
    const xml = await api.text();
    if (vpornoTvOffline(xml)) return { success: false, error: 'VPornoTv: video not found or not authorised' };
    const url = extractVPornoTvUrl(xml);
    if (!url) return { success: false, error: 'VPornoTv: no playable stream found' };
    const rawTitle = /<title>(.*?)<\/title>/i.exec(xml)?.[1] ?? /<title>(.*?)<\/title>/i.exec(pageHtml)?.[1];
    return compact({
        success: true,
        url,
        name: rawTitle ? unescapeHtml(rawTitle).trim() : undefined,
        referer: apiUrl,
        headers: { Referer: apiUrl },
    });
}
