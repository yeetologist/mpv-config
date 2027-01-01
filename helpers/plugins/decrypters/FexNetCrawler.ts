import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const shareM = /\/s\/([a-z0-9]+)/i.exec(ctx.url);
    if (!shareM) {
        return { success: false, error: 'FexNetCrawler: expected /s/<shareKey> URL' };
    }

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' };
    const tokResp = await fetchWithTimeout('https://api.fex.net/api/v1/anonymous/upload-token', {
        jar: ctx.jar,
        headers,
        timeoutMs: 12000,
    });
    const tokJson = tokResp.ok
        ? schema.read(await schema.response(tokResp), schema.object({ token: schema.optional(schema.text) }))
        : {};
    const authHeaders = tokJson.token ? { ...headers, Authorization: `Bearer ${tokJson.token}` } : headers;

    const treeResp = await fetchWithTimeout(`https://api.fex.net/api/v2/file/share/tree/${shareM[1]}`, {
        jar: ctx.jar,
        headers: authHeaders,
        timeoutMs: 15000,
    });
    if (!treeResp.ok) {
        return { success: false, error: `FexNetCrawler: tree API HTTP ${treeResp.status}` };
    }

    const tree = schema.read(
        await schema.response(treeResp),
        schema.object({
            tree: schema.optional(
                schema.object({
                    name: schema.optional(schema.text),
                    children: schema.optional(
                        schema.array(
                            schema.object({
                                name: schema.optional(schema.text),
                                download_url: schema.optional(schema.text),
                                is_dir: schema.optional(schema.boolean),
                            }),
                        ),
                    ),
                }),
            ),
        }),
    );
    const items: CrawlItem[] = [];
    for (const c of tree.tree?.children ?? []) {
        if (!c.is_dir && c.download_url) {
            items.push(compact({ url: c.download_url, name: c.name }));
        }
    }

    if (items.length === 0) {
        return { success: false, error: 'FexNetCrawler: no files found in share' };
    }
    return { success: true, title: tree.tree?.name || `Fex.net ${shareM[1]}`, items };
}
