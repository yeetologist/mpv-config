/**
 * TurbobitCore engine (Turbobit, HitFile).
 * Port of JDownloader's TurbobitCore.java:
 * Probes free download page, extracts direct link if unlocked via cookies/session,
 * otherwise fails fast on captcha/wait/premium walls (AllDebrid handles these first).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { extractPageTitle, hasCaptchaChallenge, looksOffline } from './generic_media.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: file not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const directM = /href=["'](https?:\/\/[^"']*\/download\/redirect\/[^"']+)["']/i.exec(html);
    if (directM) {
        return {
            success: true,
            url: directM[1],
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
        };
    }

    if (hasCaptchaChallenge(html) || /\/download\/free\//i.test(html)) {
        return {
            success: false,
            error: `${ctx.entry.id}: free download requires captcha/wait (use AllDebrid or cookies)`,
            captcha_required: true,
        };
    }
    if (looksOffline(html)) {
        return { success: false, error: `${ctx.entry.id}: file not found` };
    }
    return { success: false, error: `${ctx.entry.id}: unable to resolve Turbobit link` };
}
