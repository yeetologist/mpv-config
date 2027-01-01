import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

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

    const json = schema.read(
        await schema.response(bundleResp),
        schema.object({
            link: schema.optional(
                schema.object({ name: schema.optional(schema.text), hasPassword: schema.optional(schema.boolean) }),
            ),
            file: schema.optional(schema.object({ name: schema.optional(schema.text) })),
        }),
    );
    if (json.link?.hasPassword) {
        return { success: false, error: 'KoofrNet: link is password protected', password_required: true };
    }
    const name = json.file?.name || json.link?.name || required(idM[1]);
    const dlUrl = `${origin}/content/links/${idM[1]}/files/get/${encodeURIComponent(name)}?path=%2F`;
    return compact({ success: true, url: dlUrl, name, referer: finalUrl });
}
