import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { embedWorkaroundUrl } from '../kvs_embed.ts';

export function xcafeContentUrl(url: string): string {
    return embedWorkaroundUrl(url, '/');
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: xcafeContentUrl(ctx.url) });
}
