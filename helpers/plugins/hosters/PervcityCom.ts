import { resolveGenericMedia } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function pervcityTrailerUrl(html: string, pageUrl: string): string | undefined {
    const path = /(\/trailers\/[^<>"']+\.mp4)/.exec(html)?.[1];
    return path ? new URL(path, pageUrl).toString() : undefined;
}

async function resolveTrailer(ctx: PluginContext): Promise<HosterResult | undefined> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Cookie: 'warn=false' },
        timeoutMs: 15000,
    });
    if (!resp.ok) return undefined;
    const pageUrl = resp.url || ctx.url;
    const url = pervcityTrailerUrl(await resp.text(), pageUrl);
    if (!url) return undefined;
    const name = /\/trailers\/([^/]+)\.html/.exec(ctx.url)?.[1]?.replace(/-/g, ' ');
    return compact({ success: true, url, name, referer: pageUrl, headers: { Referer: pageUrl } });
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (ctx.url.includes('/trailers/')) {
        const trailer = await resolveTrailer(ctx);
        if (trailer) return trailer;
    }
    const res = await resolveGenericMedia(ctx, { allowPlaywright: false });
    if (res.success) return res;
    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'PervcityCom: account cookies required (add to cookies.txt)',
            auth_required: true,
        };
    }
    return res;
}
