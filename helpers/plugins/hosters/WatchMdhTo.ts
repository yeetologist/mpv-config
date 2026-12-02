/**
 * WatchMdhTo resolver (fyxxr.to, watchdirty.*, mdhstream.cc, mdhporn.co, ...). Port of JDownloader's getDllink(): an
 * embed link on a supported domain, on another path than the page, is resolved instead of the page
 * (JD-SYNC hoster/WatchMdhTo.java:69-96). Dead domains are rewritten by the KVS engine (JD-SYNC :49-55).
 */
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
