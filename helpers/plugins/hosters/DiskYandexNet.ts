import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function buildYandexDownloadUrl(publicUrl: string): string {
    return `https://cloud-api.yandex.com/v1/disk/public/resources/download?public_key=${encodeURIComponent(publicUrl)}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const apiUrl = buildYandexDownloadUrl(ctx.url);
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

    const json = schema.read(
        await schema.response(resp),
        schema.object({ href: schema.optional(schema.text), message: schema.optional(schema.text) }),
    );
    if (!json.href) {
        return { success: false, error: `DiskYandexNet: ${json.message || 'no download href returned'}` };
    }

    const fnM = /[?&]filename=([^&]+)/.exec(json.href);
    return compact({
        success: true,
        url: json.href,
        name: fnM ? decodeURIComponent(required(fnM[1])) : undefined,
    });
}
