import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export interface YandexResourcePayload {
    name?: string;
    type?: string;
    file?: string;
    password_protected?: boolean;
    _embedded?: {
        total?: number;
        limit?: number;
        offset?: number;
        items?: Array<{ name?: string; type?: string; file?: string; public_url?: string }>;
    };
}

export function parseYandexFolderPayload(json: YandexResourcePayload): { title: string; items: CrawlItem[] } {
    const title = json.name || 'Yandex Disk Folder';
    const items: CrawlItem[] = [];
    if (json.type === 'file' && json.file) {
        items.push(compact({ url: json.file, name: json.name }));
        return { title, items };
    }
    for (const child of json._embedded?.items ?? []) {
        if (child.type === 'file' && child.file) {
            items.push(compact({ url: child.file, name: child.name }));
        }
    }
    return { title, items };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const base = `https://cloud-api.yandex.net/v1/disk/public/resources?public_key=${encodeURIComponent(ctx.url)}&limit=100`;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' };
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    let title = 'Yandex Disk Folder';

    for (let offset = 0, page = 0; page < 10; page++) {
        const resp = await fetchWithTimeout(offset === 0 ? base : `${base}&offset=${offset}`, {
            jar: ctx.jar,
            headers,
            timeoutMs: 15000,
        });
        if (resp.status === 404) {
            return { success: false, error: 'DiskYandexNetFolder: folder not found (HTTP 404)' };
        }
        if (!resp.ok) {
            return { success: false, error: `DiskYandexNetFolder: API HTTP ${resp.status}` };
        }

        const json = schema.read(
            await schema.response(resp),
            schema.object({
                name: schema.optional(schema.text),
                type: schema.optional(schema.text),
                file: schema.optional(schema.text),
                password_protected: schema.optional(schema.boolean),
                _embedded: schema.optional(
                    schema.object({
                        total: schema.optional(schema.number),
                        limit: schema.optional(schema.number),
                        offset: schema.optional(schema.number),
                        items: schema.optional(
                            schema.array(
                                schema.object({
                                    name: schema.optional(schema.text),
                                    type: schema.optional(schema.text),
                                    file: schema.optional(schema.text),
                                    public_url: schema.optional(schema.text),
                                }),
                            ),
                        ),
                    }),
                ),
            }),
        );
        if (page === 0 && json.password_protected) {
            return {
                success: false,
                error: 'DiskYandexNetFolder: folder is password protected',
                password_required: true,
            };
        }
        const parsed = parseYandexFolderPayload(json);
        if (page === 0) title = parsed.title;
        for (const item of parsed.items) {
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            items.push(item);
        }

        const children = json._embedded?.items ?? [];
        const total = json._embedded?.total ?? children.length;
        offset += children.length;
        if (children.length === 0 || offset >= total) break;
    }

    if (items.length === 0) {
        return { success: false, error: 'DiskYandexNetFolder: no files found in folder' };
    }
    return { success: true, title, items };
}
