/**
 * UnknownPornScript4 resolver (luxuretv.com, homemoviestube.com). Port of JDownloader's hoster/UnknownPornScript4.java:
 * when the page's flashvars name a playerConfig.php, the stream is the `flvMask` in that config (a second request);
 * otherwise it is the page's <source src>.
 */
// JD-SYNC: hoster/UnknownPornScript4.java:120-143

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function usPs4PlayerConfigUrl(html: string): string | undefined {
    const flashvars = /"flashvars"\s*,\s*"([^<>"]*?)"/.exec(html)?.[1] ?? /flashvars\s*=\s*"([^<>"]+)/.exec(html)?.[1];
    if (!flashvars) return undefined;
    const cfg = /(https?:\/\/(?:www\.)?[^/]+\/playerConfig\.php[^<>"/&]+)/.exec(flashvars)?.[1];
    return cfg ? unescapeHtml(cfg) : undefined;
}

export function usPs4FlvMask(config: string, configUrl: string): string | undefined {
    const raw = /flvMask:(.*?)(%7C|;)/.exec(config)?.[1];
    if (!raw) return undefined;
    try {
        return new URL(unescapeHtml(raw), configUrl).toString();
    } catch {
        return undefined;
    }
}

export function usPs4SourceUrl(html: string, pageUrl: string): string | undefined {
    const src = /<source src="([^<>"]*?)"/.exec(html)?.[1];
    if (!src) return undefined;
    try {
        return new URL(unescapeHtml(src), pageUrl).toString();
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const pageUrl = resp.url || ctx.url;
    if (resp.status === 404 || /\/404\.php$/.test(pageUrl) || !pageUrl.includes(`${ctx.host}/`)) {
        return { success: false, error: 'UnknownPornScript4: video not found' };
    }
    if (!resp.ok) return { success: false, error: `UnknownPornScript4: HTTP ${resp.status}` };
    const html = await resp.text();

    let url: string | undefined;
    const cfgUrl = usPs4PlayerConfigUrl(html);
    if (cfgUrl) {
        const cfg = await fetchWithTimeout(cfgUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        url = usPs4FlvMask(await cfg.text(), cfgUrl);
        if (!url) return { success: false, error: 'UnknownPornScript4: flvMask not found in playerConfig' };
    } else {
        url = usPs4SourceUrl(html, pageUrl);
    }
    if (!url) return { success: false, error: 'UnknownPornScript4: no video source found' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
