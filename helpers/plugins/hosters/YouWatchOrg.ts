import { resolve as resolveXfs } from '../../engines/xfs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function normalizeYouWatchUrl(raw: string): string {
    try {
        const url = new URL(raw);
        url.protocol = 'http:';
        if (url.port === '443') url.port = '';
        return url.toString();
    } catch {
        return raw;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = normalizeYouWatchUrl(ctx.url);
    return resolveXfs(url === ctx.url ? ctx : { ...ctx, url });
}
