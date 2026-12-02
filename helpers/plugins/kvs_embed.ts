/**
 * Embed helpers for KVS standalone ports whose JD getDllink() works on an embed page (see hosters/WatchMdhTo.ts).
 */
import { applyKvsWorkingDomain, resolve as kvsResolve } from '../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';

/**
 * JD getDllink(): an embed link found on the page (and not on the page's own path) is resolved instead of the page.
 * An embed the regex finds on an unsupported domain, or on the same path, falls back to the page.
 */
export async function resolveEmbedFirst(
    ctx: PluginContext,
    embedRe: RegExp,
    isSupported: (embedUrl: string) => boolean = () => true,
): Promise<HosterResult> {
    const fetchUrl = applyKvsWorkingDomain(ctx.url, ctx.entry);
    const resp = await fetchWithTimeout(fetchUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) return kvsResolve(ctx);
    const pageUrl = resp.url || fetchUrl;
    const embed = embedRe.exec(await resp.text())?.[1];
    if (!embed || !isSupported(embed) || new URL(embed).pathname === new URL(pageUrl).pathname) {
        return kvsResolve(ctx);
    }
    return kvsResolve({ ...ctx, url: embed });
}

/** JD useEmbedWorkaround(): an /embed/<fuid> URL is replaced by the content page https://<host><prefix><fuid>/. */
export function embedWorkaroundUrl(url: string, prefix: string): string {
    const u = new URL(url);
    const m = /^\/embed\/(\d+)\/?$/i.exec(u.pathname);
    return m ? `https://${u.host}${prefix}${m[1]}/` : url;
}
