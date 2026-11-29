/**
 * EvilangelCore engine (~17 AdultTime / EvilAngel network sites).
 * Port of JDownloader's hoster/EvilangelCore.java:
 * Cookie/account-authenticated video extractor. Fails fast with auth_required when no cookies/creds exist.
 */
import { getPluginAuth } from '../lib/cookies.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { extractMediaCandidates, extractPageTitle } from './generic_media.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const auth = getPluginAuth(ctx.entry.id);
    if (ctx.jar.size === 0 && !auth.cookie && !auth.token) {
        return {
            success: false,
            error: `${ctx.entry.id}: account cookies required (add to cookies.txt or JD_AUTH_${ctx.entry.id.toUpperCase()}_COOKIE)`,
            auth_required: true,
        };
    }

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
    const title = extractPageTitle(html);

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return {
            success: true,
            url: cands[0].url,
            name: title,
            referer: pageUrl,
            headers: { Cookie: ctx.jar.toHeader(), Referer: pageUrl },
        };
    }

    return {
        success: false,
        error: `${ctx.entry.id}: no playable stream found (session cookies may be expired)`,
        auth_required: true,
    };
}
