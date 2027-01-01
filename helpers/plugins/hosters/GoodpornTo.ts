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
