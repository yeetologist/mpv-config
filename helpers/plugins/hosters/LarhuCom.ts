import { resolve as resolveXfs } from '../../engines/xfs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function normalizeLarhuUrl(rawUrl: string): string {
    try {
        const u = new URL(rawUrl);
        const m = /\/play\.php\?id=([a-z0-9]{12})(?:[&#]|$)/i.exec(u.pathname + u.search);
        return m ? `${u.origin}/embed-${m[1]}.html` : rawUrl;
    } catch {
        return rawUrl;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = normalizeLarhuUrl(ctx.url);
    return resolveXfs(url === ctx.url ? ctx : { ...ctx, url });
}
