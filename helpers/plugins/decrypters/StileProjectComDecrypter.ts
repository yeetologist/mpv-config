/**
 * StileProjectComDecrypter (pornrabbit.com, stileproject.com). Port of PornEmbedParser with the allowResult() override:
 * the own /embed/<id> player and the own video pages are never results (JD-SYNC decrypter/StileProjectComDecrypter.java:88-100).
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const OWN_PAGE_OR_PLAYER =
    /^https?:\/\/(?:www\.)?(?:pornrabbit\.com|stileproject\.com)\/(?:embed\/\d+|video\/[a-z0-9_-]+-\d+\.html|videos\/\d+\/[a-z0-9_-]+\/?)/i;

export function allowStileProjectUrl(url: string): boolean {
    return !OWN_PAGE_OR_PLAYER.test(url);
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, {}, { allow: allowStileProjectUrl });
}
