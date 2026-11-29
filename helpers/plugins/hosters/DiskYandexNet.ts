/**
 * DiskYandexNet resolver (disk.yandex.com, disk.yandex.ru, disk.yandex.net, yadi.sk).
 * Port of JDownloader's hoster/DiskYandexNet.java:
 * Calls Yandex Disk public API `/v1/disk/public/resources/download?public_key=<url>` -> direct `href`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const apiUrl = `https://cloud-api.yandex.net/v1/disk/public/resources/download?public_key=${encodeURIComponent(ctx.url)}`;
    const resp = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'DiskYandexNet: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `DiskYandexNet: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as { href?: string; message?: string };
    if (!json.href) {
        return { success: false, error: `DiskYandexNet: ${json.message || 'no download href returned'}` };
    }

    const fnM = /[?&]filename=([^&]+)/.exec(json.href);
    return {
        success: true,
        url: json.href,
        name: fnM ? decodeURIComponent(fnM[1]) : undefined,
    };
}
