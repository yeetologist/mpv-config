import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export function pornadoPornhubEmbed(url: string): string | undefined {
    let query: URLSearchParams;
    try {
        query = new URL(url).searchParams;
    } catch {
        return undefined;
    }
    const id = query.get('id') ?? '';
    if (!/^ph[a-f0-9]+$/.test(id) || query.get('d') !== null) return undefined;
    return `https://www.pornhub.com/embed/${id}`;
}

export function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const embed = pornadoPornhubEmbed(ctx.url);
    if (embed) return Promise.resolve({ success: true, items: [{ url: embed }] });
    return pornEmbedCrawl(ctx);
}
