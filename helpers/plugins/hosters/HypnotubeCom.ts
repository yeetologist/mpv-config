/**
 * HypnotubeCom resolver (hypnotube.com and shesfreaky.com, /video/<slug>-<id>.html or /embed/<id>).
 * Port of JDownloader's hoster/HypnotubeCom.java, anonymous path:
 * 1. Embed URLs are mapped to the /video/-<id>.html page (Java lines 192-202).
 * 2. Age gate: POST {timeZone, languages} JSON to the gate URL, then follow its redirect (Java lines 155-175).
 * 3. Among <source src type=video/mp4> tags take the largest sizes='N' (first wins ties) (Java lines 208-220).
 */

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { absoluteUrl } from '../jd_sources.ts';

export function pickHypnotubeSource(html: string, pageUrl: string): string | undefined {
    let best: string | undefined;
    let bestSize = -1;
    for (const m of html.matchAll(/<source src="https?:\/\/[^"]+"[^>]*type=.video\/mp4.[^>]*>/g)) {
        const tag = m[0];
        const raw = /src="(https?:\/\/[^"]+)/.exec(tag)?.[1];
        if (!raw) continue;
        const size = Number(/sizes\s*=\s*'(\d+)/.exec(tag)?.[1] ?? -1);
        if (best === undefined || size > bestSize) {
            best = unescapeHtml(raw);
            bestSize = size;
        }
    }
    return best ? absoluteUrl(best, pageUrl) : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const embed = /\/embed\/(\d+)/i.exec(ctx.url)?.[1];
    let target = ctx.url;
    if (embed) target = new URL(`/video/-${embed}.html`, ctx.url).toString();

    let page = await fetchWithTimeout(target, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'HypnotubeCom: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `HypnotubeCom: HTTP ${page.status}` };
    let pageUrl = page.url || target;

    if (new URL(pageUrl).pathname.toLowerCase().includes('/age-gate')) {
        const gate = await fetchWithTimeout(pageUrl, {
            jar: ctx.jar,
            method: 'POST',
            body: JSON.stringify({
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                languages: ['en-US', 'en'],
            }),
            headers: { ...headers, 'Content-Type': 'application/json' },
            timeoutMs: 15000,
        });
        const answer: unknown = await gate.json().catch(() => null);
        const obj = typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {};
        if (obj.blocked === true) return { success: false, error: 'HypnotubeCom: age gate blocked (IP)' };
        if (typeof obj.redirect === 'string') {
            page = await fetchWithTimeout(absoluteUrl(obj.redirect, pageUrl) ?? obj.redirect, {
                jar: ctx.jar,
                headers,
                timeoutMs: 15000,
            });
            pageUrl = page.url || pageUrl;
        }
    }
    if (new URL(pageUrl).pathname.toLowerCase().includes('/blocked')) {
        return { success: false, error: 'HypnotubeCom: age gate blocked (IP)' };
    }
    const url = pickHypnotubeSource(await page.text(), pageUrl);
    if (!url) return { success: false, error: 'HypnotubeCom: no playable stream found' };
    return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
}
