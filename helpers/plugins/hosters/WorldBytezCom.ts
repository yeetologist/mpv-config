import { resolve as resolveXfs } from '../../engines/xfs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const LOGIN_REDIRECT_RE = /\/\?op=login&redirect=([a-z0-9]+)/i;

export function normalizeWorldBytezUrl(raw: string): string {
    const fuid = LOGIN_REDIRECT_RE.exec(raw)?.[1];
    if (!fuid) return raw;
    try {
        return new URL(`/d/${fuid}`, new URL(raw).origin).toString();
    } catch {
        return raw;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = normalizeWorldBytezUrl(ctx.url);
    return resolveXfs(url === ctx.url ? ctx : { ...ctx, url });
}
