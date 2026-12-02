/**
 * PrivateRecordsCom decrypter (privaterecords.life, private-records.com, privat-zapisi.biz, webcamvau.com).
 * Port of JDownloader's decrypter/PrivateRecordsCom.java: a dead domain (webcamvau.com) is requested from the main
 * domain (getContentURL), then the PornEmbedParser flow runs. The self-hosted get_file player source is a spec
 * override (decrypter:PrivateRecordsCom regexes), which the engine tries before any embed-less fallback.
 * JD-SYNC decrypter/PrivateRecordsCom.java:49-53 (dead domains), decrypter/PrivateRecordsCom.java:73-79 (isSelfhosted)
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const MAIN_HOST = 'privaterecords.life';
const DEAD_HOSTS = ['webcamvau.com'];

/** JD getContentURL(): a URL on a dead domain is requested under the plugin's main host. */
export function privateRecordsContentUrl(url: string): string {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return url;
    }
    if (!DEAD_HOSTS.includes(u.hostname.toLowerCase().replace(/^www\./, ''))) return url;
    u.hostname = MAIN_HOST;
    return u.toString();
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const url = privateRecordsContentUrl(ctx.url);
    return pornEmbedCrawl({ ...ctx, url, host: url === ctx.url ? ctx.host : MAIN_HOST });
}
