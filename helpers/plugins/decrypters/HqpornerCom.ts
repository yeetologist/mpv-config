/**
 * HqpornerCom decrypter (hqporner.com, hqpornerpro.com).
 * Port of JDownloader's decrypter/HqpornerCom.java: prepareBrowser() sends Referer https://hqporner.com/ because some
 * URLs return 404 without it. The rest is the PornEmbedParser flow (porn_embed engine) with that header added.
 * JD-SYNC decrypter/HqpornerCom.java:44-48
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export const HQPORNER_REFERER = 'https://hqporner.com/';

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    return pornEmbedCrawl(ctx, { Referer: HQPORNER_REFERER });
}
