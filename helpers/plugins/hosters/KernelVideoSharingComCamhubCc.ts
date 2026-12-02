/**
 * KernelVideoSharingComCamhubCc resolver (camhub.cc, camhub.world, camhub.one, camhub.tv, zzpornozz.xyz).
 * Port of JDownloader's getDllink() override: when the page has no KVS player data, JD follows the self-embed link
 * `/[xx/]embed/<fuid>` (else the first https iframe) and runs the KVS parse on that page.
 * JD-SYNC hoster/KernelVideoSharingComCamhubCc.java:70-100
 */
import { resolve as kvsResolve, parseKvsHtml } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** Page JD requests next; undefined when the current HTML already has KVS player data. */
export function camhubNextUrl(html: string, pageUrl: string): string | undefined {
    if (parseKvsHtml(html, pageUrl)) return undefined;
    const fid = /\/videos?\/(\d+)/i.exec(pageUrl)?.[1];
    if (fid && !/\/embed\//i.test(pageUrl)) {
        const embed = new RegExp(`(/(?:[a-z0-9]{2}/)?embed/${fid})`).exec(html)?.[1];
        if (embed) return new URL(embed, pageUrl).toString();
    }
    return /<iframe[^>]*src="(https?:\/\/[^"]+)"/.exec(html)?.[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const pageUrl = resp.url || ctx.url;
    const next = resp.ok ? camhubNextUrl(await resp.text(), pageUrl) : undefined;
    return kvsResolve(next ? { ...ctx, url: next } : ctx);
}
