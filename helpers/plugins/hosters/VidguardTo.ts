/**
 * VidguardTo resolver (9 domains: vidguard.*, vgfplay.*, listeamed.*, vembed.*).
 * Port of JDownloader's hoster/VidguardTo.java + embed stream extraction:
 * 1. Tries /e/<fuid> embed page (generic HTML5/packed-JS/Playwright sniffer <=12s)
 * 2. Fails fast on /d/ interactive image click-captcha
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { sniffMediaUrl } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fidM = /\/(?:e|v|d)\/([A-Za-z0-9]+)/.exec(ctx.url);
    const origin = new URL(ctx.url).origin;
    const embedUrl = fidM ? `${origin}/e/${fidM[1]}` : ctx.url;

    const resp = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: `${origin}/` },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'VidguardTo: video not found (HTTP 404)' };
    }
    if (resp.ok) {
        const html = await resp.text();
        const title = extractPageTitle(html);
        const cands = extractMediaCandidates(html, resp.url || embedUrl);
        if (cands.length > 0) {
            return {
                success: true,
                url: cands[0].url,
                name: title,
                referer: resp.url || embedUrl,
                headers: { Referer: resp.url || embedUrl },
            };
        }
        // Vidguard embed uses obfuscated JS (AAEncode/SVG) to initialize player -> Playwright network sniff
        const sniffed = await sniffMediaUrl(resp.url || embedUrl, { timeoutMs: 12000, referer: `${origin}/` });
        if (sniffed.url) {
            return {
                success: true,
                url: sniffed.url,
                name: title || sniffed.title,
                referer: sniffed.headers?.Referer || embedUrl,
                headers: sniffed.headers,
            };
        }
    }

    return {
        success: false,
        error: 'VidguardTo: stream not found on embed page (/d/ download requires click captcha)',
        captcha_required: true,
    };
}
