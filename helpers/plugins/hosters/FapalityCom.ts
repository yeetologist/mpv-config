import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function fapalityContentUrl(url: string): string {
    const u = new URL(url);
    const m = /^\/embed\/(\d+)\/?$/i.exec(u.pathname);
    return m ? `https://${u.host}/${m[1]}/` : url;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsResolve({ ...ctx, url: fapalityContentUrl(ctx.url) });
}
