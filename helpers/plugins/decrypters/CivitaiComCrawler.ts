/**
 * CivitaiComCrawler decrypter (civitai.com).
 * Port of JDownloader's decrypter/CivitaiComCrawler.java:
 * Models, posts and profiles are crawled through the public REST API (page HTML is a JS app):
 *   /api/v1/models/<id>                  -> modelVersions[].files[].downloadUrl + images[].url
 *   /api/v1/images?postId=<id>&nsfw=X    -> items[].url
 *   /api/v1/images?username=<name>&nsfw=X (paginated via metadata.nextPage)
 * JD hands the URLs to its own hoster/DirectHTTP; the direct media URL is the same.
 */
// JD-SYNC: decrypter/CivitaiComCrawler.java:114-191 (models/posts/user dispatch), 203-264 (files+images), 326-397 (pagination)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export const CIVITAI_API_BASE = 'https://civitai.com/api/v1';

interface CivitaiFile {
    name?: string;
    downloadUrl?: string;
}

interface CivitaiImage {
    id?: number | string;
    url?: string;
    type?: string;
}

interface CivitaiModelVersion {
    id?: number | string;
    name?: string;
    files?: CivitaiFile[];
    images?: CivitaiImage[];
}

export interface CivitaiModelPayload {
    name?: string;
    modelVersions?: CivitaiModelVersion[];
}

export interface CivitaiImagesPayload {
    items?: CivitaiImage[];
    metadata?: { nextPage?: string | null };
}

function pushItem(
    items: CrawlItem[],
    seen: Set<string>,
    url: string | undefined,
    name?: string,
    referer?: string,
): void {
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    items.push({ url, name: name || url.split('/').pop() || 'Civitai media', referer });
}

/** Files + preview images of every model version (CivitaiComCrawler.java:193-264). */
export function parseCivitaiModelPayload(
    payload: CivitaiModelPayload,
    referer: string,
    modelVersionId?: string | null,
): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    const versions = payload.modelVersions ?? [];
    // JD keeps only the requested version when ?modelVersionId= is given (CivitaiComCrawler.java:99-136).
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

/** `items[]` of an /api/v1/images response, deduped by image id (CivitaiComCrawler.java:155-185, 341-377). */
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
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Referer: ctx.url,
    };

    const getJson = async <T>(url: string): Promise<{ ok: boolean; status: number; data: T | null }> => {
        const resp = await fetchWithTimeout(url, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) return { ok: false, status: resp.status, data: null };
        return { ok: true, status: resp.status, data: (await resp.json()) as T };
    };

    if (kind.toLowerCase() === 'models') {
        const res = await getJson<CivitaiModelPayload>(`${CIVITAI_API_BASE}/models/${encodeURIComponent(id)}`);
        if (!res.ok || !res.data) {
            return { success: false, error: `CivitaiComCrawler: models API HTTP ${res.status}` };
        }
        const modelVersionId = new URL(ctx.url).searchParams.get('modelVersionId');
        const items = parseCivitaiModelPayload(res.data, ctx.url, modelVersionId);
        if (items.length === 0) {
            return { success: false, error: 'CivitaiComCrawler: model has no downloadable files' };
        }
        return { success: true, title: res.data.name || id, items };
    }

    const query =
        kind.toLowerCase() === 'posts'
            ? `postId=${encodeURIComponent(id)}&nsfw=X`
            : `username=${encodeURIComponent(id)}&limit=100&nsfw=X`;

    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    let nextPage: string | null = `${CIVITAI_API_BASE}/images?${query}`;
    for (let page = 0; nextPage && page < MAX_IMAGE_PAGES; page++) {
        const res: JsonResult<CivitaiImagesPayload> = await getJson<CivitaiImagesPayload>(nextPage);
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
        // JD stops paginating when a page brought no new items (CivitaiComCrawler.java:389-394).
        if (fresh === 0) break;
        nextPage = res.data.metadata?.nextPage ?? null;
    }

    if (items.length === 0) {
        return { success: false, error: 'CivitaiComCrawler: no images/media found' };
    }
    return { success: true, title: id, items };
}
