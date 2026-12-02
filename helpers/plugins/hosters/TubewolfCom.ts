/**
 * TubewolfCom resolver (tubewolf.com). Port of JDownloader's findRealVideoURLOnEmbedPage() override: an embed URL is
 * replaced by the movie page it links to (JD-SYNC hoster/TubewolfCom.java:85-92). Other URLs use the generic KVS flow.
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractTubewolfMovieUrl(html: string): string | undefined {
    return /id="video-textblock">\s*<a href="(https?:\/\/[^/]+\/movies\/[a-z0-9-]+\/?)/.exec(html)?.[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (!/^\/embed\/\d+/.test(new URL(ctx.url).pathname)) return kvsResolve(ctx);
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const movie = resp.ok ? extractTubewolfMovieUrl(await resp.text()) : undefined;
    return kvsResolve({ ...ctx, url: movie ?? ctx.url });
}
