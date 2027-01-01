import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import { sniffMediaUrl } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

function bestcamTitle(html: string): string | undefined {
    const raw =
        /class="breadcrumb-item active" aria-current="page">([^<]+)<\/li>/.exec(html)?.[1] ??
        /property="og:title" content="([^"]+)/.exec(html)?.[1];
    return raw ? unescapeHtml(raw).trim() : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const target = ctx.url.replace(/\/embed\//i, '/');
    const resp = await fetchWithTimeout(target, { jar: ctx.jar, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'BestcamTv: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `BestcamTv: HTTP ${resp.status}` };
    const pageUrl = resp.url || target;
    const html = await resp.text();
    const sniffed = await sniffMediaUrl(pageUrl, { timeoutMs: 12000, referer: ctx.url });
    if (!sniffed.url) return { success: false, error: 'BestcamTv: no stream found (browser sniffing failed)' };
    return compact({
        success: true,
        url: sniffed.url,
        name: bestcamTitle(html) ?? sniffed.title,
        referer: sniffed.headers?.Referer || pageUrl,
        headers: sniffed.headers,
    });
}
