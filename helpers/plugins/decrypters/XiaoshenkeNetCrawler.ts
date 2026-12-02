/**
 * XiaoshenkeNetCrawler decrypter (xiaoshenke.net/videoh|videotr|videox/<hex>). Port of JDownloader's
 * decrypter/XiaoshenkeNetCrawler.java: a pure redirect to the hosting site, no page is fetched. The target is not
 * a xiaoshenke URL, so chain.ts cannot loop back here.
 */
// JD-SYNC: decrypter/XiaoshenkeNetCrawler.java:76-88

import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export function xiaoshenkeRedirect(url: string): string | null {
    const m = /\/video(h|videotr|x)\/([a-f0-9]+)/i.exec(url);
    if (!m) return null;
    const type = m[1].toLowerCase();
    const id = m[2];
    if (type === 'h') return `https://mydaddy.cc/video/${id}/`;
    if (type === 'videotr') return `https://www.porntrex.com/embed/${id}`;
    return `https://sxyprn.com/post/${id}.html`;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const target = xiaoshenkeRedirect(ctx.url);
    if (!target) return { success: false, error: 'XiaoshenkeNetCrawler: unsupported URL' };
    return { success: true, items: [{ url: target, referer: ctx.url }] };
}
