/**
 * WildPornstarsComCrawler (wild-pornstars.com). Port of PornEmbedParser with the allowResult() override: the own
 * /embed/<id> player and the own video pages are never results (JD-SYNC decrypter/WildPornstarsComCrawler.java:74-84).
 * shortcut: JD returnRedirectToUnsupportedLinkAsResult is not ported (see WatchFreeCom.ts).
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const OWN_PAGE_OR_PLAYER = /^https?:\/\/(?:www\.)?wild-pornstars\.com\/(?:embed\/\d+|videos\/\d+\/[\w-]+\/)/i;

export function allowWildPornstarsUrl(url: string): boolean {
    return !OWN_PAGE_OR_PLAYER.test(url);
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, {}, { allow: allowWildPornstarsUrl });
}
