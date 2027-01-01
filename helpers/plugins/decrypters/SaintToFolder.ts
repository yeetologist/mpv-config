import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const OLD_ROW_RE = /<tr class="file-list__file">([\s\S]*?)<\/tr>/g;
const FILE_DWN_RE = /file_dwn\('(https?:\/\/[^']+)'\)/;
const DATA_ID_RE = /data-id="([a-zA-Z0-9\-_]+)"/g;
const FILES_JSON_RE = /const[^>]*FILES[^>]*=[^>]*(\[[\s\S]*?\])\s*;/;

function absolute(raw: string, pageUrl: string): string | null {
    try {
        return new URL(unescapeHtml(raw).trim(), pageUrl).toString();
    } catch {
        return null;
    }
}

function dataIdUrl(id: string, pageUrl: string): string | null {
    try {
        return `https://${new URL(pageUrl).host}/d/${id}`;
    } catch {
        return null;
    }
}

export function parseSaintFolderHtml(html: string, pageUrl: string): CrawlItem[] | null {
    const rows = Array.from(html.matchAll(OLD_ROW_RE));
    if (rows.length > 0) {
        const items: CrawlItem[] = [];
        for (const row of rows) {
            const url = FILE_DWN_RE.exec(required(row[1]))?.[1];
            if (!url) continue;
            const abs = absolute(url, pageUrl);
            if (!abs) continue;
            const name = /class="filename"[^>]*>([^<]+)<\/a>/.exec(required(row[1]))?.[1];
            items.push(compact({ url: abs, name: name ? unescapeHtml(name).trim() : undefined, referer: pageUrl }));
        }
        return items;
    }

    const ids = Array.from(html.matchAll(DATA_ID_RE), (m) => required(m[1]));
    if (ids.length > 0) {
        const names = Array.from(html.matchAll(/data-name="([^"]+)"/g), (m) => unescapeHtml(required(m[1])));
        const items: CrawlItem[] = [];
        for (const [i, id] of ids.entries()) {
            const url = dataIdUrl(id, pageUrl);
            if (!url) continue;
            items.push(compact({ url, name: names.length === ids.length ? names[i] : undefined, referer: pageUrl }));
        }
        return items;
    }

    const json = FILES_JSON_RE.exec(html)?.[1];
    if (json) {
        try {
            const list = schema.read(
                schema.parse(json),
                schema.array(
                    schema.object({
                        id: schema.optional(schema.union([schema.text, schema.number])),
                        name: schema.optional(schema.text),
                    }),
                ),
            );
            const items: CrawlItem[] = [];
            for (const entry of list) {
                if (entry?.id === undefined || entry.id === null) continue;
                const url = dataIdUrl(String(entry.id), pageUrl);
                if (!url) continue;
                items.push(compact({ url, name: entry.name, referer: pageUrl }));
            }
            return items;
        } catch {
            return [];
        }
    }
    return null;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'SaintToFolder: album not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `SaintToFolder: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*Album is private, removed/.test(html)) {
        return { success: false, error: 'SaintToFolder: album is private or removed' };
    }
    if (/>\s*No files in this album\s*</.test(html)) {
        return { success: false, error: 'SaintToFolder: album is empty' };
    }

    const items = parseSaintFolderHtml(html, pageUrl);
    if (items === null) {
        return { success: false, error: 'SaintToFolder: unknown album layout' };
    }
    if (items.length === 0) {
        return { success: false, error: 'SaintToFolder: album is empty' };
    }
    const titleM = /<title>([^<]+) - Saint Video Hosting<\/title>/.exec(html) ?? /<h1[^>]*>([^<]+)<\/h1>/.exec(html);
    const title = titleM ? unescapeHtml(required(titleM[1])).trim() : extractPageTitle(html) || ctx.entry.id;
    return { success: true, title, items };
}
