/**
 * WatchFreeCom (watchfree.com). Port of PornEmbedParser: own video pages are never results (canHandle in
 * JD PornEmbedParser.allowResult, JD-SYNC decrypter/WatchFreeCom.java:56-63). The 404/"Page not found" offline markers
 * are in helpers/spec_overrides/kvs_porn_embed.json.
 * shortcut: JD returnRedirectToUnsupportedLinkAsResult (redirect to an external site is the result) is not ported; the
 * redirect is followed, so a page that only redirects out yields no items.
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const OWN_VIDEO_PAGE = /^https?:\/\/(?:www\.)?watchfree\.com\/video\/[a-z0-9-]+-\d+\.html/i;

export function allowWatchFreeUrl(url: string): boolean {
    return !OWN_VIDEO_PAGE.test(url);
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, {}, { allow: allowWatchFreeUrl });
}
