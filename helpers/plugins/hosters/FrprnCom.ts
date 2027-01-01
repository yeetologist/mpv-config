import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function frprnContentUrl(url: string): string {
    const m = /^\/(?:videos|embed)\/(\d+)\//i.exec(new URL(url).pathname);
    return m ? `https://frprn.com/embed/${m[1]}` : url;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: frprnContentUrl(ctx.url) });
}
