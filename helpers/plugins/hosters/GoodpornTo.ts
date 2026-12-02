/**
 * GoodpornTo resolver (goodporn.se / goodporn.to / sincity.is).
 * Port of JDownloader's hoster/GoodpornTo.java: goodporn.se and goodporn.to are listed as dead domains and are
 * rewritten to the main domain sincity.is (getWorkingDomain / rewriteHost); the KVS flow then runs on sincity.is.
 * JD-SYNC hoster/GoodpornTo.java:42-57
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const DOMAINS = ['goodporn.se', 'goodporn.to', 'sincity.is'];
const MAIN_DOMAIN = 'sincity.is';

export function goodpornContentUrl(url: string): string {
    const u = new URL(url);
    if (!DOMAINS.includes(u.hostname.toLowerCase().replace(/^www\./, ''))) return url;
    u.hostname = MAIN_DOMAIN;
    return u.toString();
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: goodpornContentUrl(ctx.url) });
}
