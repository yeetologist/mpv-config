import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function extractLinkboxItemId(rawUrl: string): string | null {
    const m = /\/(?:file|f-detail|a\/f)\/([A-Za-z0-9_-]+)/i.exec(rawUrl) ?? /[?&]itemId=([A-Za-z0-9_-]+)/i.exec(rawUrl);
    return m?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const itemId = extractLinkboxItemId(ctx.url);
    if (!itemId) {
        return { success: false, error: 'LinkboxTo: unable to extract itemId from URL' };
    }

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

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            status: schema.optional(schema.number),
            msg: schema.optional(schema.text),
            data: schema.optional(
                schema.object({
                    itemInfo: schema.optional(
                        schema.object({
                            name: schema.optional(schema.text),
                            url: schema.optional(schema.text),
                            resolutionList: schema.optional(
                                schema.array(
                                    schema.object({
                                        url: schema.optional(schema.text),
                                        resolution: schema.optional(schema.text),
                                    }),
                                ),
                            ),
                        }),
                    ),
                }),
            ),
        }),
    );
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
        if (required(resList[0]).url) {
            return compact({
                success: true,
                url: required(resList[0]).url,
                name: info.name,
                referer: 'https://www.linkbox.to/',
            });
        }
    }
    if (info.url) {
        return compact({ success: true, url: info.url, name: info.name, referer: 'https://www.linkbox.to/' });
    }

    return { success: false, error: 'LinkboxTo: no playable URL in itemInfo' };
}
