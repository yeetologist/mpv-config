/**
 * DiskYandexNetFolder decrypter (disk.yandex.com/ru/net, yadi.sk folders).
 * Port of JDownloader's decrypter/DiskYandexNetFolder.java:
 * Queries `https://cloud-api.yandex.net/v1/disk/public/resources?public_key=<url>&limit=100`
 * -> extracts direct `file` download URLs for every item in the folder.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface YandexResourcePayload {
    name?: string;
    type?: string;
    file?: string;
    _embedded?: {
        items?: Array<{ name?: string; type?: string; file?: string; public_url?: string }>;
    };
}

export function parseYandexFolderPayload(json: YandexResourcePayload): { title: string; items: CrawlItem[] } {
    const title = json.name || 'Yandex Disk Folder';
    const items: CrawlItem[] = [];
    if (json.type === 'file' && json.file) {
        items.push({ url: json.file, name: json.name });
        return { title, items };
    }
    for (const child of json._embedded?.items ?? []) {
        if (child.type === 'file' && child.file) {
            items.push({ url: child.file, name: child.name });
        }
    }
    return { title, items };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const apiUrl = `https://cloud-api.yandex.net/v1/disk/public/resources?public_key=${encodeURIComponent(ctx.url)}&limit=100`;
    const resp = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'DiskYandexNetFolder: folder not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `DiskYandexNetFolder: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as YandexResourcePayload;
    const { title, items } = parseYandexFolderPayload(json);
    if (items.length === 0) {
        return { success: false, error: 'DiskYandexNetFolder: no files found in folder' };
    }
    return { success: true, title, items };
}
