import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const OWN_PAGE_OR_PLAYER = /^https?:\/\/(?:www\.)?wild-pornstars\.com\/(?:embed\/\d+|videos\/\d+\/[\w-]+\/)/i;

export function allowWildPornstarsUrl(url: string): boolean {
    return !OWN_PAGE_OR_PLAYER.test(url);
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, {}, { allow: allowWildPornstarsUrl });
}
