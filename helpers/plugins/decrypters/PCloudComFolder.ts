import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { extractPCloudCode } from '../hosters/PCloudCom.ts';

export interface PCloudNode {
    name?: string;
    isfolder?: boolean;
    fileid?: number;
    contents?: PCloudNode[];
}

const nodeSchema: schema.Schema<PCloudNode> = schema.lazy(() =>
    schema.object({
        name: schema.optional(schema.text),
        isfolder: schema.optional(schema.boolean),
        fileid: schema.optional(schema.number),
        contents: schema.optional(schema.array(nodeSchema)),
    }),
);
export function flattenPCloudFiles(node: PCloudNode | undefined): Array<{ fileid: number; name: string }> {
    const out: Array<{ fileid: number; name: string }> = [];
    if (!node) return out;
    if (!node.isfolder && node.fileid) {
        out.push({ fileid: node.fileid, name: node.name || String(node.fileid) });
        return out;
    }
    for (const child of node.contents ?? []) {
        out.push(...flattenPCloudFiles(child));
    }
    return out;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const info = extractPCloudCode(ctx.url);
    if (!info) {
        return { success: false, error: 'PCloudComFolder: missing ?code= parameter' };
    }

    const apiHost = info.eu ? 'https://eapi.pcloud.com' : 'https://api.pcloud.com';
    const resp = await fetchWithTimeout(`${apiHost}/showpublink?code=${encodeURIComponent(info.code)}`, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `PCloudComFolder: API HTTP ${resp.status}` };
    }

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            result: schema.optional(schema.number),
            error: schema.optional(schema.text),
            metadata: schema.optional(nodeSchema),
        }),
    );
    if (json.result !== 0 || !json.metadata) {
        return { success: false, error: `PCloudComFolder: ${json.error || 'invalid publink'}` };
    }

    const files = flattenPCloudFiles(json.metadata);
    if (files.length === 0) {
        return { success: false, error: 'PCloudComFolder: folder is empty' };
    }

    const items: CrawlItem[] = [];
    for (const f of files.slice(0, 50)) {
        const dlResp = await fetchWithTimeout(
            `${apiHost}/getpublinkdownload?code=${encodeURIComponent(info.code)}&fileid=${f.fileid}`,
            { jar: ctx.jar, headers: { 'User-Agent': DEFAULT_USER_AGENT }, timeoutMs: 10000 },
        ).catch(() => null);
        if (!dlResp?.ok) continue;
        const dlJson = schema.read(
            await schema.response(dlResp).catch(() => null),
            schema.nullable(
                schema.object({
                    hosts: schema.optional(schema.array(schema.text)),
                    path: schema.optional(schema.text),
                }),
            ),
        );
        if (dlJson?.hosts?.length && dlJson.path) {
            items.push({ url: `https://${dlJson.hosts[0]}${dlJson.path}`, name: f.name });
        }
    }

    if (items.length === 0) {
        return { success: false, error: 'PCloudComFolder: unable to fetch file download URLs' };
    }
    return { success: true, title: json.metadata.name || 'pCloud Folder', items };
}
