/**
 * UnknownPornScript8Crawler (pornziz.com, xnhub.com). Port of PornEmbedParser with the allowResult() override: the own
 * /embed/<id> player and the own video pages are never results (JD-SYNC decrypter/UnknownPornScript8Crawler.java:84-99).
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const OWN_PAGE_OR_PLAYER =
    /^https?:\/\/(?:www\.)?(?:pornziz\.com|xnhub\.com)\/(?:embed\/\d+|video\/[a-z0-9-]+-\d+\.html)/i;

export function allowUnknownPornScript8Url(url: string): boolean {
    return !OWN_PAGE_OR_PLAYER.test(url);
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, {}, { allow: allowUnknownPornScript8Url });
}
