import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import {
    getSexPage,
    isSexUserUrl,
    type SexPage,
    sexCrawlerCanHandle,
    sexImageOrExternal,
    sexLinkOut,
    sexUserItems,
    toHttps,
} from '../sex_com_shared.ts';

const LINK_OUT = /^\/link\/out\?id=\d+$/i;
const SHORTS = /(?:[a-z]{2}\/)?shorts\/(?:creator\/)?(([\w-]+)\/video\/([\w-]+))/i;
const PIN_OR_GIF = /^\/(?:pin\/\d+(?:-[a-z0-9-]+)?\/|[a-z]{2}\/pics\/\d+|(?:[a-z]{2}\/)?gifs\/\d+\/?)/i;

export interface ShortsResponse {
    media?: {
        subscriptionRequired?: unknown;
        mediaPurchaseRequired?: unknown;
        sources?: { fullPath?: unknown }[];
    };
}

export function shortsResult(data: ShortsResponse, contenturl: string, shortstitle: string): DecrypterResult {
    const media = data.media;
    if (media?.subscriptionRequired === true || media?.mediaPurchaseRequired === true) {
        return { success: false, error: 'sex.com: short needs a subscription or purchase', auth_required: true };
    }
    const normal: CrawlItem[] = [];
    const blurred: CrawlItem[] = [];
    for (const source of media?.sources ?? []) {
        if (typeof source.fullPath !== 'string') continue;
        const isBlurred = /blurred/i.test(source.fullPath);
        const item: CrawlItem = {
            url: new URL(source.fullPath, 'https://shorts.sex.com/').toString(),
            name: `${shortstitle}${isBlurred ? '_blurred' : ''}.mp4`,
            referer: contenturl,
        };
        (isBlurred ? blurred : normal).push(item);
    }
    const items = normal.length > 0 ? normal : blurred;
    if (items.length === 0) return { success: false, error: 'sex.com: short has no sources' };
    return { success: true, items };
}

async function shortsItems(contenturl: string, pathname: string, ctx: PluginContext): Promise<DecrypterResult> {
    const m = SHORTS.exec(pathname);
    if (!m) return { success: false, error: 'sex.com: not a shorts URL' };
    const shortspath = m[1] ?? '';
    const shortstitle = (m[3] ?? '').replace(/-/g, ' ').trim();
    const resp = await fetchWithTimeout(
        `https://shorts.sex.com/api/media/getMedia?relativeUrl=${encodeURIComponent(shortspath)}`,
        { jar: ctx.jar, headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' }, timeoutMs: 15000 },
    );
    if (resp.status === 404) return { success: false, error: 'sex.com: short not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `sex.com: HTTP ${resp.status} ${resp.statusText}` };
    return shortsResult(
        schema.read(
            await schema.response(resp),
            schema.object({
                media: schema.optional(
                    schema.object({
                        subscriptionRequired: schema.optional(schema.unknown),
                        mediaPurchaseRequired: schema.optional(schema.unknown),
                        sources: schema.optional(
                            schema.array(schema.object({ fullPath: schema.optional(schema.unknown) })),
                        ),
                    }),
                ),
            }),
        ),
        contenturl,
        shortstitle,
    );
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const contenturl = toHttps(ctx.url);
    const requested = new URL(contenturl);
    if (LINK_OUT.test(requested.pathname + requested.search)) return sexLinkOut(contenturl, ctx.jar);

    let page: SexPage = await getSexPage(contenturl, ctx.jar);
    if (page.status === 404 || page.status === 502 || page.status === 410) {
        return { success: false, error: `${ctx.entry.id}: page offline (HTTP ${page.status})` };
    }
    const redirect = /onclick="window\.location\.href='(\/[^<>"]*?)'/.exec(page.html)?.[1];
    if (redirect) page = await getSexPage(new URL(redirect, page.url).toString(), ctx.jar);

    if (isSexUserUrl(contenturl)) {
        if (!sexCrawlerCanHandle(page.url)) return { success: false, error: `${ctx.entry.id}: page not found` };
        return { success: true, items: await sexUserItems(page, sexCrawlerCanHandle, ctx.jar) };
    }
    if (SHORTS.test(requested.pathname)) return shortsItems(contenturl, requested.pathname, ctx);
    if (PIN_OR_GIF.test(requested.pathname)) {
        if (!sexCrawlerCanHandle(page.url)) return { success: false, error: `${ctx.entry.id}: page not found` };
        const items = sexImageOrExternal(page);
        if (items.length === 0) return { success: false, error: `${ctx.entry.id}: no image found (plugin defect)` };
        return { success: true, items };
    }
    return { success: false, error: `${ctx.entry.id}: unsupported sex.com page type (JD: plugin defect)` };
}
