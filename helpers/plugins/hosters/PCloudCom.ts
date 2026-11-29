/**
 * PCloudCom resolver (u.pcloud.link, e.pcloud.link, my.pcloud.com, pcloud.com).
 * Port of JDownloader's hoster/PCloudCom.java:
 * Extracts `code` -> calls `getpublinkdownload?code=<code>` JSON API -> `https://<host><path>`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractPCloudCode(rawUrl: string): { code: string; eu: boolean } | null {
    const m = /[?&]code=([A-Za-z0-9]+)/.exec(rawUrl);
    if (!m) return null;
    const eu = /(?:^|\.)e\.pcloud\.link$/i.test(new URL(rawUrl).hostname);
    return { code: m[1], eu };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const info = extractPCloudCode(ctx.url);
    if (!info) {
        return { success: false, error: 'PCloudCom: missing ?code= parameter' };
    }

    const apiHost = info.eu ? 'https://eapi.pcloud.com' : 'https://api.pcloud.com';
    const resp = await fetchWithTimeout(`${apiHost}/getpublinkdownload?code=${encodeURIComponent(info.code)}`, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `PCloudCom: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as { result?: number; error?: string; hosts?: string[]; path?: string };
    if (json.result !== 0 || !json.hosts?.length || !json.path) {
        return { success: false, error: `PCloudCom: ${json.error || 'unable to get publink download'}` };
    }

    const dlUrl = `https://${json.hosts[0]}${json.path}`;
    const name = decodeURIComponent(json.path.split('/').pop() || info.code);
    return { success: true, url: dlUrl, name };
}
