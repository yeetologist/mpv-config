import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export const CIVITAI_API_BASE = 'https://civitai.com/api/v1';

const mediaId = schema.union([schema.number, schema.text]);
const image = schema.object({
    id: schema.optional(mediaId),
    url: schema.optional(schema.text),
    type: schema.optional(schema.text),
});
const modelSchema = schema.object({
    name: schema.optional(schema.text),
    modelVersions: schema.optional(
        schema.array(
            schema.object({
                id: schema.optional(mediaId),
                name: schema.optional(schema.text),
                files: schema.optional(
                    schema.array(
                        schema.object({
                            name: schema.optional(schema.text),
                            downloadUrl: schema.optional(schema.text),
                        }),
                    ),
                ),
                images: schema.optional(schema.array(image)),
            }),
        ),
    ),
});
const imagesSchema = schema.object({
    items: schema.optional(schema.array(image)),
    metadata: schema.optional(schema.object({ nextPage: schema.optional(schema.nullable(schema.text)) })),
});
export type CivitaiModelPayload = schema.Input<typeof modelSchema>;
export type CivitaiImagesPayload = schema.Input<typeof imagesSchema>;
function pushItem(
    items: CrawlItem[],
    seen: Set<string>,
    url: string | undefined,
    name?: string,
    referer?: string,
): void {
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    items.push(compact({ url, name: name || url.split('/').pop() || 'Civitai media', referer }));
}

export function parseCivitaiModelPayload(
    payload: CivitaiModelPayload,
    referer: string,
    modelVersionId?: string | null,
): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    const versions = payload.modelVersions ?? [];
    const selected =
        modelVersionId && versions.length > 1
            ? versions.filter((version) => version.id !== undefined && String(version.id) === modelVersionId)
            : [];
    for (const version of selected.length > 0 ? selected : versions) {
        for (const file of version.files ?? []) {
            pushItem(items, seen, file.downloadUrl, file.name, referer);
        }
        for (const image of version.images ?? []) {
            pushItem(items, seen, image.url, undefined, referer);
        }
    }
    return items;
}

export function parseCivitaiImagesPayload(payload: CivitaiImagesPayload, referer: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const image of payload.items ?? []) {
        if (!image.url) continue;
        const key = image.id !== undefined ? String(image.id) : image.url;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ url: image.url, name: image.url.split('/').pop() || 'Civitai media', referer });
    }
    return items;
}

const MAX_IMAGE_PAGES = 100;

interface JsonResult<T> {
    ok: boolean;
    status: number;
    data: T | null;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const path = new URL(ctx.url).pathname;
    const target = /^\/(models|posts|user)\/([^/?#]+)/i.exec(path);
    if (!target) {
        return { success: false, error: 'CivitaiComCrawler: unsupported URL' };
    }
    const [, kind, id] = target;
    if (!kind || !id) return { success: false, error: 'Invalid Civitai URL' };
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Referer: ctx.url,
    };

    const getJson = async <S extends schema.Schema>(
        expected: S,
        url: string,
    ): Promise<{ ok: boolean; status: number; data: schema.Input<S> | null }> => {
        const resp = await fetchWithTimeout(url, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) return { ok: false, status: resp.status, data: null };
        return { ok: true, status: resp.status, data: schema.read(await schema.response(resp), expected) };
    };

    if (kind.toLowerCase() === 'models') {
        const res = await getJson(modelSchema, `${CIVITAI_API_BASE}/models/${encodeURIComponent(id)}`);
        if (!res.ok || !res.data) {
            return { success: false, error: `CivitaiComCrawler: models API HTTP ${res.status}` };
        }
        const modelVersionId = new URL(ctx.url).searchParams.get('modelVersionId');
        const items = parseCivitaiModelPayload(res.data, ctx.url, modelVersionId);
        if (items.length === 0) {
            return { success: false, error: 'CivitaiComCrawler: model has no downloadable files' };
        }
        return compact({ success: true, title: res.data.name || id, items });
    }

    const query =
        kind.toLowerCase() === 'posts'
            ? `postId=${encodeURIComponent(id)}&nsfw=X`
            : `username=${encodeURIComponent(id)}&limit=100&nsfw=X`;

    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    let nextPage: string | null = `${CIVITAI_API_BASE}/images?${query}`;
    for (let page = 0; nextPage && page < MAX_IMAGE_PAGES; page++) {
        const res: JsonResult<CivitaiImagesPayload> = await getJson(imagesSchema, nextPage);
        if (!res.ok || !res.data) {
            if (page === 0) {
                return { success: false, error: `CivitaiComCrawler: images API HTTP ${res.status}` };
            }
            break;
        }
        const pageItems = parseCivitaiImagesPayload(res.data, ctx.url);
        if (pageItems.length === 0) {
            if (page === 0) {
                return { success: false, error: 'CivitaiComCrawler: no images/media found' };
            }
            break;
        }
        let fresh = 0;
        for (const item of pageItems) {
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            fresh++;
            items.push(item);
        }
        if (fresh === 0) break;
        nextPage = res.data.metadata?.nextPage ?? null;
    }

    if (items.length === 0) {
        return { success: false, error: 'CivitaiComCrawler: no images/media found' };
    }
    return compact({ success: true, title: id, items });
}
