/**
 * SexCom decrypter (sex.com). Port of JDownloader's decrypter/SexCom.java decryptIt(), for the free/anonymous paths:
 * - /link/out?id=: the redirect target (JD's intended behaviour; see sexLinkOut),
 * - /user/<name>/<board>/: every handled link of the profile, paged (sexUserItems),
 * - /video/<id>: the PornEmbedParser embeds, else the /video/embed page's stream URL, else the /link/out source,
 * - pin/picture pages: the external "From" link, else the image.
 * JD-SYNC decrypter/SexCom.java:85-196 (decryptIt), decrypter/SexCom.java:199-206 (isOffline)
 */
import { parsePornEmbedHtml } from '../../engines/porn_embed.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import {
    getSexPage,
    isSexUserUrl,
    type SexPage,
    sexComCanHandle,
    sexImageOrExternal,
    sexLinkOut,
    sexTitle,
    sexUserItems,
    toHttps,
} from '../sex_com_shared.ts';

const LINK_OUT = /^\/link\/out\?id=\d+$/i;
const VIDEO_PATH = /^\/video\/\d+/i;

/** JD findLink(): embeds first (never back into sex.com itself), then the embed page's stream, then the link/out. */
async function videoItems(page: SexPage, ctx: PluginContext): Promise<CrawlItem[]> {
    const embeds = parsePornEmbedHtml(page.html, page.url, ctx.host, {}).items.filter(
        (item) => !/^(?:www\.)?sex\.com$/i.test(new URL(item.url).hostname),
    );
    if (embeds.length > 0) return embeds;

    const embedPath = /"(\/video\/embed[^<>"]*?)"/.exec(page.html)?.[1];
    const body = embedPath ? await getSexPage(new URL(embedPath, page.url).toString(), ctx.jar) : page;
    const title = sexTitle(body.html);
    const stream =
        /(?:file|src):\s*("|')(\/video\/stream[^<>"]*?)\1/.exec(body.html)?.[2] ??
        /file:[\t\n\r ]*?"([^<>"]*?)"/.exec(body.html)?.[1] ??
        /src: '([^<>']+)',\s*type: 'video\/mp4'/.exec(body.html)?.[1];
    if (stream) {
        return [
            {
                url: new URL(stream, body.url).toString(),
                name: title ? `${title}.mp4` : undefined,
                referer: body.url,
            },
        ];
    }
    const link =
        /"(\/link\/out\?id=\d+)" data-hostname/.exec(body.html)?.[1] ??
        /href="([^<>"]+)" data-rel="source"/.exec(body.html)?.[1];
    if (link) return [{ url: new URL(link, body.url).toString(), referer: body.url }];
    return [];
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const contenturl = toHttps(ctx.url);
    const requested = new URL(contenturl);
    if (LINK_OUT.test(requested.pathname + requested.search)) return sexLinkOut(contenturl, ctx.jar);

    let page = await getSexPage(contenturl, ctx.jar);
    if (page.status === 404 || page.status === 502) {
        return { success: false, error: `${ctx.entry.id}: page offline (HTTP ${page.status})` };
    }
    const redirect = /onclick="window\.location\.href='(\/[^<>"]*?)'/.exec(page.html)?.[1];
    if (redirect) page = await getSexPage(new URL(redirect, page.url).toString(), ctx.jar);

    const path = new URL(page.url).pathname;
    let items: CrawlItem[];
    if (isSexUserUrl(page.url)) {
        items = await sexUserItems(page, sexComCanHandle, ctx.jar);
    } else if (VIDEO_PATH.test(path) || /<h1>\s*Video\s*.*?Pin/.test(page.html)) {
        items = await videoItems(page, ctx);
    } else {
        items = sexImageOrExternal(page);
    }
    if (items.length === 0) return { success: false, error: `${ctx.entry.id}: no video, image or link found` };
    return { success: true, items };
}
