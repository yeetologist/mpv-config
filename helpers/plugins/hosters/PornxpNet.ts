import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function pickPornxpSource(html: string, pageUrl: string): string | undefined {
    let best: { url: string; height: number } | undefined;
    for (const m of html.matchAll(/<source src="([^"]+)"[^>]*type="video\/mp4"/gi)) {
        const height = Number(/(\d+)\.mp4$/.exec(required(m[1]))?.[1]);
        if (Number.isNaN(height)) continue;
        try {
            const url = new URL(required(m[1]), pageUrl).toString();
            if (!best || height > best.height) best = { url, height };
        } catch {}
    }
    return best?.url;
}

export function pornxpTitle(html: string): string | undefined {
    const raw = /class="player_details"[^>]*><h1>([^<]+)<\/h1>/.exec(html)?.[1];
    return raw ? unescapeHtml(raw).trim() : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = /\/videos\/(\d+)/.exec(ctx.url)?.[1];
    if (!id) return { success: false, error: 'PornxpNet: unrecognised URL' };
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'PornxpNet: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `PornxpNet: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    if (!pageUrl.includes(id)) return { success: false, error: 'PornxpNet: video not found (redirected away)' };
    const html = await resp.text();
    const url = pickPornxpSource(html, pageUrl);
    if (!url) return { success: false, error: 'PornxpNet: no playable stream found' };
    return compact({ success: true, url, name: pornxpTitle(html), referer: pageUrl, headers: { Referer: pageUrl } });
}
