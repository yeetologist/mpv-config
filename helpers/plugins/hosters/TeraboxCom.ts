import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function extractTeraboxShortUrl(rawUrl: string): string | null {
    const m = /\/s\/([A-Za-z0-9_-]+)/.exec(rawUrl) ?? /[?&]surl=([A-Za-z0-9_-]+)/.exec(rawUrl);
    if (!m) return null;
    const id = required(m[1]);
    return id.startsWith('1') && id.length > 15 ? id.slice(1) : id;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const surl = extractTeraboxShortUrl(ctx.url);
    if (!surl) {
        return { success: false, error: 'TeraboxCom: unsupported share URL' };
    }

    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: ctx.url,
        Accept: 'application/json',
    };

    const listUrl = `${origin}/share/list?app_id=250528&shorturl=${encodeURIComponent(surl)}&root=1`;
    const resp = await fetchWithTimeout(listUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `TeraboxCom: API HTTP ${resp.status}` };
    }

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            errno: schema.optional(schema.number),
            list: schema.optional(
                schema.array(
                    schema.object({
                        server_filename: schema.optional(schema.text),
                        dlink: schema.optional(schema.text),
                        isdir: schema.optional(schema.number),
                    }),
                ),
            ),
        }),
    );
    const file = (json.list ?? []).find((f) => f.dlink);
    if (file?.dlink) {
        return compact({
            success: true,
            url: file.dlink,
            name: file.server_filename,
            referer: ctx.url,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: ctx.url } : { Referer: ctx.url },
        });
    }

    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'TeraboxCom: dlink requires Terabox cookies (`ndus`) in cookies.txt',
            auth_required: true,
        };
    }
    return { success: false, error: `TeraboxCom: share list returned errno=${json.errno ?? 'unknown'}` };
}
