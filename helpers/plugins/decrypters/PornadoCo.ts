/**
 * PornadoCo decrypter (pornado.co, tubesafari.com).
 * Port of JDownloader's decrypter/PornadoCo.java decryptIt(): a `video?id=ph<hex>` link without `d` is the PornHub embed,
 * emitted directly without a page request. Every other link runs the PornEmbedParser flow (porn_embed engine).
 * JD-SYNC decrypter/PornadoCo.java:74-90
 */
import { crawl as pornEmbedCrawl } from '../../engines/porn_embed.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD: `id.matches("ph[a-f0-9]+") && d == null` -> https://www.pornhub.com/embed/<id>. */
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
