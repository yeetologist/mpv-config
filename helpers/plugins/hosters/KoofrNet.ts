/**
 * KoofrNet resolver (koofr.net, k00.fr, koofr.eu).
 * Port of JDownloader's hoster/KoofrNet.java:
 * Follows k00.fr redirect to `/links/<uuid>` -> fetches `/api/v2/public/links/<uuid>/bundle` -> direct content URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'KoofrNet: link not found (HTTP 404)' };
    }
    const finalUrl = resp.url || ctx.url;
    const idM = /\/links\/([a-f0-9-]{8,})/i.exec(finalUrl);
    if (!idM) {
        return { success: false, error: 'KoofrNet: unable to extract public link UUID' };
    }

    const origin = new URL(finalUrl).origin;
    const bundleResp = await fetchWithTimeout(`${origin}/api/v2/public/links/${idM[1]}/bundle`, {
        jar: ctx.jar,
        headers: { ...headers, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (!bundleResp.ok) {
        return { success: false, error: `KoofrNet: bundle API HTTP ${bundleResp.status}` };
    }

    const json = (await bundleResp.json()) as {
        link?: { name?: string; hasPassword?: boolean };
        file?: { name?: string };
    };
    if (json.link?.hasPassword) {
        return { success: false, error: 'KoofrNet: link is password protected', password_required: true };
    }
    const name = json.file?.name || json.link?.name || idM[1];
    const dlUrl = `${origin}/content/links/${idM[1]}/files/get/${encodeURIComponent(name)}?path=%2F`;
    return { success: true, url: dlUrl, name, referer: finalUrl };
}
