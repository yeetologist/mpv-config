import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function porncideStreamUrl(html: string, pageUrl: string): string | undefined {
    const base = /var src_d\s*=\s*"([^"]+)"/.exec(html)?.[1];
    return base ? new URL(`${base}/0`, pageUrl).toString() : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'PorncideOnline: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `PorncideOnline: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const url = porncideStreamUrl(html, pageUrl);
    if (!url) return { success: false, error: 'PorncideOnline: no stream found' };
    const title = /class\s*=\s*"title"[^>]*>\s*(.*?)\s*</.exec(html)?.[1];
    return compact({
        success: true,
        url,
        name: title ? unescapeHtml(title).trim() : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
