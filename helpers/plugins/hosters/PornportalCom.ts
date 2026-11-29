/**
 * PornportalCom resolver (64 domains: Brazzers, RealityKings, BangBros, Mofos, DigitalPlayground, etc.).
 * Port of JDownloader's hoster/PornportalCom.java:
 * Cookie/account-authenticated video extractor using cookies.txt / .env auth.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { getPluginAuth } from '../../lib/cookies.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const auth = getPluginAuth(ctx.entry.id);
    if (ctx.jar.size === 0 && !auth.cookie && !auth.token) {
        return {
            success: false,
            error: 'PornportalCom: account cookies required (add to cookies.txt or JD_AUTH_PORNPORTALCOM_COOKIE)',
            auth_required: true,
        };
    }

    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `PornportalCom: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return {
            success: true,
            url: cands[0].url,
            name: extractPageTitle(html),
            referer: pageUrl,
            headers: { Cookie: ctx.jar.toHeader(), Referer: pageUrl },
        };
    }
    return { success: false, error: 'PornportalCom: no stream found (cookies may be expired)', auth_required: true };
}
