import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { resolveEmbedFirst } from '../kvs_embed.ts';

export const WATCHMDH_EMBED_RE = /(https?:\/\/[^/]*\/embed\/\d+)/;

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    const domains = ctx.entry.domains.map((d) => d.toLowerCase());
    return resolveEmbedFirst(ctx, WATCHMDH_EMBED_RE, (embed) => {
        const host = new URL(embed).hostname.toLowerCase();
        return domains.some((d) => host.includes(d));
    });
}
