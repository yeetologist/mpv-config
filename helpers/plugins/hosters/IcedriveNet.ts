import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'IcedriveNet: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `IcedriveNet: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const fileIdM = /data-file-id=["'](\d+)["']|"fileId"\s*:\s*(\d+)/i.exec(html);
    const fileId = fileIdM?.[1] || fileIdM?.[2];
    if (fileId) {
        const apiResp = await fetchWithTimeout(
            `https://icedrive.net/API/Internal/V1/?request=public-download-link&id=${fileId}`,
            {
                jar: ctx.jar,
                headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: pageUrl, Accept: 'application/json' },
                timeoutMs: 12000,
            },
        );
        if (apiResp.ok) {
            const json = schema.read(
                await schema.response(apiResp),
                schema.object({
                    data: schema.optional(schema.array(schema.object({ url: schema.optional(schema.text) }))),
                    url: schema.optional(schema.text),
                }),
            );
            const dl = json.url || json.data?.[0]?.url;
            if (dl) {
                return compact({ success: true, url: dl, name: title, referer: pageUrl });
            }
        }
    }

    return { success: false, error: 'IcedriveNet: unable to extract public download link' };
}
