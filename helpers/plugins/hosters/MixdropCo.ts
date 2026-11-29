/**
 * MixdropCo resolver (37 domains: mixdrop.*, mxdrop.*, m1xdrop.*).
 * Port of JDownloader's hoster/MixdropCo.java + embed MDCore.wurl unpacker:
 * 1. Fetches /e/<id> embed page (zero captcha) and unpacks Dean Edwards JS for `MDCore.wurl`
 * 2. Falls back to generic media extraction or fails fast on /f/ captcha
 */
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { unpackAllPackers } from '../../lib/unpack.ts';

export function extractMixdropEmbedUrl(html: string, baseUrl: string): string | null {
    const corpus = [html, ...unpackAllPackers(html)].join('\n');
    for (const re of [/MDCore\.wurl\s*=\s*["']([^"']+)["']/i, /wurl\s*=\s*["']((?:https?:)?\/\/[^"']+)["']/i]) {
        const m = re.exec(corpus);
        if (m) {
            try {
                const raw = m[1].startsWith('//') ? `https:${m[1]}` : m[1];
                return new URL(raw, baseUrl).toString();
            } catch {
                // continue
            }
        }
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const idM = /\/(?:e|f)\/([a-z0-9]+)/i.exec(ctx.url);
    const origin = new URL(ctx.url).origin;
    const embedUrl = idM ? `${origin}/e/${idM[1]}` : ctx.url;

    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: `${origin}/`,
    };

    const resp = await fetchWithTimeout(embedUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'MixdropCo: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MixdropCo: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || embedUrl;
    const html = await resp.text();
    if (/WE ARE SORRY|can't find the file|illustration-notfound/i.test(html)) {
        return { success: false, error: 'MixdropCo: file deleted or not found' };
    }

    const title = extractPageTitle(html)?.replace(/\s*-\s*MixDrop\s*$/i, '');
    const wurl = extractMixdropEmbedUrl(html, pageUrl);
    if (wurl) {
        return {
            success: true,
            url: wurl,
            name: title,
            referer: pageUrl,
            headers: { Referer: pageUrl },
        };
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: 'MixdropCo: captcha required', captcha_required: true };
    }
    return { success: false, error: 'MixdropCo: MDCore.wurl not found on embed page' };
}
