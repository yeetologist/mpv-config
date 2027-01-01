import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const MAIN_HOST = 'privaterecords.life';
const DEAD_HOSTS = ['webcamvau.com'];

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
