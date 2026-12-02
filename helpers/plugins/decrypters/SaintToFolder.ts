/**
 * SaintToFolder decrypter (saint2.su and mirrors).
 * Port of JDownloader's decrypter/SaintToFolder.java: three page layouts are supported
 * (old `<tr class="file-list__file">` rows, `data-id` attributes, and the modern
 * `const FILES = [...]` JSON), all producing `/d/<file_id>` links for the SaintTo hoster.
 */
// JD-SYNC: decrypter/SaintToFolder.java:81-208 (parseVeryOld / parseOld / parseJSON)
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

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
        // JD always rebuilds `https://<host>/d/<file_id>` (SaintToFolder.java:161,187).
        return `https://${new URL(pageUrl).host}/d/${id}`;
    } catch {
        return null;
    }
}

/** Returns null when none of the three known layouts matched. */
export function parseSaintFolderHtml(html: string, pageUrl: string): CrawlItem[] | null {
    // 1. Very old layout: direct file links inside <tr class="file-list__file"> rows.
    const rows = Array.from(html.matchAll(OLD_ROW_RE));
    if (rows.length > 0) {
        const items: CrawlItem[] = [];
        for (const row of rows) {
            const url = FILE_DWN_RE.exec(row[1])?.[1];
            if (!url) continue;
            const abs = absolute(url, pageUrl);
            if (!abs) continue;
            const name = /class="filename"[^>]*>([^<]+)<\/a>/.exec(row[1])?.[1];
            items.push({ url: abs, name: name ? unescapeHtml(name).trim() : undefined, referer: pageUrl });
        }
        return items;
    }

    // 2. Old layout: data-id attributes -> /d/<file_id>.
    const ids = Array.from(html.matchAll(DATA_ID_RE), (m) => m[1]);
    if (ids.length > 0) {
        const names = Array.from(html.matchAll(/data-name="([^"]+)"/g), (m) => unescapeHtml(m[1]));
        const items: CrawlItem[] = [];
        for (let i = 0; i < ids.length; i++) {
            const url = dataIdUrl(ids[i], pageUrl);
            if (!url) continue;
            items.push({ url, name: names.length === ids.length ? names[i] : undefined, referer: pageUrl });
        }
        return items;
    }

    // 3. Modern layout: `const FILES = [{id, name, size}, ...];`
    const json = FILES_JSON_RE.exec(html)?.[1];
    if (json) {
        try {
            const list = JSON.parse(json) as Array<{ id?: string | number; name?: string }>;
            const items: CrawlItem[] = [];
            for (const entry of list) {
                if (entry?.id === undefined || entry.id === null) continue;
                const url = dataIdUrl(String(entry.id), pageUrl);
                if (!url) continue;
                items.push({ url, name: entry.name, referer: pageUrl });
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
    const title = titleM ? unescapeHtml(titleM[1]).trim() : extractPageTitle(html) || ctx.entry.id;
    return { success: true, title, items };
}
