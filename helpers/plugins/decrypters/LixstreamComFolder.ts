import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const API_BASE = 'https://api.lixstreamingcaio.com/v2';

export function parseLixstreamFolderResponse(
    json: { suid?: string; files?: Array<{ id?: string; display_name?: string; share_id?: string }> },
    origin: string,
): CrawlItem[] {
    const suid = json.suid || '';
    const items: CrawlItem[] = [];
    for (const f of json.files ?? []) {
        const sid = f.share_id || f.id;
        if (!sid) continue;
        const url = suid ? `${origin}/s/${suid}/${sid}` : `${origin}/s/${sid}`;
        items.push({ url, name: (f.display_name || sid).replace(/\.m3u8$/i, '') });
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const idM = /\/(?:s|e|d|v|f)\/([A-Za-z0-9_-]+)/.exec(ctx.url);
    if (!idM) {
        return { success: false, error: 'LixstreamComFolder: unable to extract share ID' };
    }

    const origin = new URL(ctx.url).origin;
    const resp = await fetchWithTimeout(`${API_BASE}/s/home/resources/${idM[1]}`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/json',
            Referer: ctx.url,
        },
        body: '',
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'LixstreamComFolder: folder not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `LixstreamComFolder: API HTTP ${resp.status}` };
    }

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            suid: schema.optional(schema.text),
            files: schema.optional(
                schema.array(
                    schema.object({
                        id: schema.optional(schema.text),
                        display_name: schema.optional(schema.text),
                        share_id: schema.optional(schema.text),
                    }),
                ),
            ),
        }),
    );
    const items = parseLixstreamFolderResponse(json, origin);
    if (items.length === 0) {
        return { success: false, error: 'LixstreamComFolder: no files found' };
    }
    return { success: true, title: `Lixstream ${idM[1]}`, items };
}
