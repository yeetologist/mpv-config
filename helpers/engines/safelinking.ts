/**
 * abstractSafeLinking engine (SafeLinking link container decrypters).
 * Port of JDownloader's decrypter/abstractSafeLinking.java.
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../lib/plugin_types.ts';
import { extractPageTitle, hasCaptchaChallenge } from './generic_media.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: container requires captcha`, captcha_required: true };
    }
    if (/name=["']link-password["']|Enter\s+password/i.test(html)) {
        return { success: false, error: `${ctx.entry.id}: container is password protected`, password_required: true };
    }

    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/<a[^>]+class=["'][^"']*link-url[^"']*["'][^>]*href=["']([^"']+)["']/gi)) {
        const u = unescapeHtml(m[1]).trim();
        if (/^https?:\/\//i.test(u) && !seen.has(u)) {
            seen.add(u);
            items.push({ url: u, referer: pageUrl });
        }
    }

    if (items.length === 0) {
        return { success: false, error: `${ctx.entry.id}: no links extracted from SafeLinking container` };
    }
    return { success: true, title: extractPageTitle(html) || ctx.entry.id, items };
}
