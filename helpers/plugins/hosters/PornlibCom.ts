import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export function pickPornlibFile(body: string): { url?: string; title?: string } {
    if (!body.trimStart().startsWith('{')) return {};
    try {
        const entries = schema.read(
            schema.parse(body),
            schema.object({
                title: schema.optional(schema.unknown),
                files: schema.optional(
                    schema.object({ hq: schema.optional(schema.unknown), lq: schema.optional(schema.unknown) }),
                ),
            }),
        );
        const url = [entries.files?.hq, entries.files?.lq].find((u): u is string => typeof u === 'string' && u !== '');
        return compact({ url, title: typeof entries.title === 'string' ? entries.title.trim() : undefined });
    } catch {
        return {};
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const u = new URL(ctx.url);
    const id = /\/video\/[a-z0-9-]+-(\d+)/i.exec(u.pathname)?.[1];
    if (!id) return { success: false, error: 'PornlibCom: unrecognised URL' };
    const host = u.hostname.replace(/^www\./, '');
    const api = `https://www.${host}/player_config_json/?vid=${id}&aid=0&domain_id=0&embed=0&ref=null&check_speed=0`;
    const resp = await fetchWithTimeout(api, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Referer: ctx.url,
            Accept: 'application/json, text/javascript, */*; q=0.01',
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'PornlibCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `PornlibCom: HTTP ${resp.status}` };
    const { url, title } = pickPornlibFile(await resp.text());
    if (!url) return { success: false, error: 'PornlibCom: no stream found' };
    return compact({ success: true, url, name: title, referer: ctx.url, headers: { Referer: ctx.url } });
}
