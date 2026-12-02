/**
 * UnknownPornScript1Crawler (pornsteep.com, vidxporn.com). Port of PornEmbedParser.allowResult(): links that this crawler
 * handles itself (own video pages) are never results (JD-SYNC decrypter/UnknownPornScript1Crawler.java:61-67, PornEmbedParser.java:161-168).
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const OWN_VIDEO_PAGE = /^https?:\/\/(?:www\.)?(?:pornsteep\.com|vidxporn\.com)\/video\/[a-z0-9-]+-\d+\.html/i;

export function allowUnknownPornScript1Url(url: string): boolean {
    return !OWN_VIDEO_PAGE.test(url);
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, {}, { allow: allowUnknownPornScript1Url });
}
