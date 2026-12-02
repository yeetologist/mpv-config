/**
 * LinkboxTo resolver (6 domains: linkbox.to, linkbox.zone, sharezweb.com, linkbox.cloud, linkbox.fun, lbx.mobi).
 * Port of JDownloader's hoster/LinkboxTo.java:
 * Queries `https://www.linkbox.to/api/file/detail?itemId=<id>` -> highest quality resolution or direct `url`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractLinkboxItemId(rawUrl: string): string | null {
    const m = /\/(?:file|f-detail|a\/f)\/([A-Za-z0-9_-]+)/i.exec(rawUrl) ?? /[?&]itemId=([A-Za-z0-9_-]+)/i.exec(rawUrl);
    return m ? m[1] : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const itemId = extractLinkboxItemId(ctx.url);
    if (!itemId) {
        return { success: false, error: 'LinkboxTo: unable to extract itemId from URL' };
    }

    /* JD-SYNC: hoster/LinkboxTo.java:180-185 - API base is `https://www.<host>/api` + platform/pf/lan query. */
    const apiHost = new URL(ctx.url).hostname.toLowerCase().replace(/^www\./, '');
    const query = new URLSearchParams({
        platform: 'web',
        pf: 'web',
        lan: 'en',
        itemId,
        needUser: '1',
        needTpInfo: '1',
        token: '',
    });
    const resp = await fetchWithTimeout(`https://www.${apiHost}/api/file/detail?${query.toString()}`, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'application/json, text/plain, */*',
            Referer: `https://www.linkbox.cloud/f-detail/${itemId}`,
        },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `LinkboxTo: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as {
        status?: number;
        msg?: string;
        data?: {
            itemInfo?: {
                name?: string;
                url?: string;
                resolutionList?: Array<{ url?: string; resolution?: string }>;
            };
        };
    };
    const info = json.data?.itemInfo;
    if (!info) {
        return { success: false, error: `LinkboxTo: ${json.msg || 'file not found'}` };
    }

    const resList = (info.resolutionList ?? []).filter((r) => r.url);
    if (resList.length > 0) {
        resList.sort(
            (a, b) =>
                (Number.parseInt((b.resolution ?? '0').replace(/\D/g, ''), 10) || 0) -
                (Number.parseInt((a.resolution ?? '0').replace(/\D/g, ''), 10) || 0),
        );
        if (resList[0].url) {
            return { success: true, url: resList[0].url, name: info.name, referer: 'https://www.linkbox.to/' };
        }
    }
    if (info.url) {
        return { success: true, url: info.url, name: info.name, referer: 'https://www.linkbox.to/' };
    }

    return { success: false, error: 'LinkboxTo: no playable URL in itemInfo' };
}
