import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function hclipsContentUrl(url: string): string {
    const u = new URL(url);
    const m = /^\/embed\/(\d+)\/?$/i.exec(u.pathname);
    return m ? `https://${u.host}/videos/dummystring-${m[1]}` : url;
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: hclipsContentUrl(ctx.url) });
}
