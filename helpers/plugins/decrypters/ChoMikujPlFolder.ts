/**
 * ChoMikujPlFolder decrypter (chomikuj.pl).
 * Port of JDownloader's decrypter/ChoMikujPlFolder.java:
 * Folder pages do not contain the file list; JD POSTs /action/Files/FilesList with
 * ChomikName + folderId + __RequestVerificationToken + pageNr and parses the returned HTML list.
 */
// JD-SYNC: decrypter/ChoMikujPlFolder.java:393-491 (files list POST + item parsing), 600-601 (token)
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const FILE_BLOCK_RES = [
    /<li class="fileItemContainer"([\s\S]*?)href="javascript:;"/gi,
    /class="fileinfo tab"([\s\S]*?)class="filedescription"/gi,
    /class="fileinfo tab"([\s\S]*?)href="javascript:;"/gi,
];

const SUBFOLDER_RE = /<a href="(\/[^"]+)" rel="\d+" title="([^<"]*?)"/gi;

/** File entries of a choMikuj files-list response (JD citation above). */
export function extractChomikFolderFiles(html: string, baseUrl: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    const add = (rawUrl: string, name?: string) => {
        try {
            const abs = new URL(unescapeHtml(rawUrl), baseUrl).toString();
            if (!/^https?:\/\//i.test(abs) || seen.has(abs)) return;
            seen.add(abs);
            items.push({ url: abs, name: name?.trim() || undefined, referer: baseUrl });
        } catch {
            // ignore malformed href
        }
    };

    for (const blockRe of FILE_BLOCK_RES) {
        let found = 0;
        for (const block of html.matchAll(blockRe)) {
            const body = block[1];
            if (!/rel="\d+"/.test(body)) continue;
            const hrefM = /<li><a href="(\/[^"]*?)"/i.exec(body);
            if (!hrefM) continue;
            const nameM = /downloadContext" href="[^"]+" title="([^<"]+)"/i.exec(body);
            add(hrefM[1], nameM?.[1]);
            found++;
        }
        if (found > 0) return items;
    }

    // JD crawls subfolders too; only surface them when the page listed no files (keeps mpv playlists playable).
    for (const m of html.matchAll(SUBFOLDER_RE)) add(m[1], m[2]);
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'ChoMikujPlFolder: folder not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `ChoMikujPlFolder: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (html.includes('Nie znaleziono - błąd 404')) {
        return { success: false, error: 'ChoMikujPlFolder: folder offline (404 page)' };
    }
    if (!/class="greenActionButton"|name="FolderId"/.test(html)) {
        return { success: false, error: 'ChoMikujPlFolder: no folder markers on page' };
    }
    // JD getError(): banned owner / missing chomik / mainpage redirect (ChoMikujPlFolder.java:600-615).
    if (/Konto czasowo zablokowane|Chomik o takiej nazwie nie istnieje|Nie znaleziono - błąd 404/i.test(html)) {
        return { success: false, error: 'ChoMikujPlFolder: folder offline or owner banned' };
    }

    const username =
        /name="(?:chomikId|ChomikName)" type="hidden" value="(.+?)"/i.exec(html)?.[1] ??
        /id="__(?:accno|accname)" name="__(?:accno|accname)" type="hidden" value="(.+?)"/i.exec(html)?.[1] ??
        /name="friendId" type="hidden" value="(.+?)"/i.exec(html)?.[1] ??
        /&amp;(?:chomikId|ChomikName)=(.+?)"/i.exec(html)?.[1];
    const folderId =
        /type="hidden" name="FolderId" value="(\d+)"/i.exec(html)?.[1] ??
        /name="FolderId" type="hidden" value="(\d+)"/i.exec(html)?.[1];
    const token = /<input name="__RequestVerificationToken"\s*type="hidden"\s*value="([^"]+)"/i.exec(html)?.[1];
    if (!username || !folderId || !token) {
        return { success: false, error: 'ChoMikujPlFolder: ChomikName/FolderId/token not found' };
    }

    // Password protected folders need the /action/Files/FolderPassword flow; not handled here.
    if (/id="LoginToFolder"|name="Password"/i.test(html) && !/class="fileItemContainer"/i.test(html)) {
        return { success: false, error: 'ChoMikujPlFolder: folder is password protected', password_required: true };
    }

    const listUrl = new URL('/action/Files/FilesList', pageUrl).toString();
    const listResp = await fetchWithTimeout(listUrl, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: pageUrl,
        },
        body: new URLSearchParams({
            ChomikName: username,
            folderId,
            __RequestVerificationToken: token,
            pageNr: '1',
        }).toString(),
        timeoutMs: 15000,
    });
    if (!listResp.ok) {
        return { success: false, error: `ChoMikujPlFolder: files list HTTP ${listResp.status}` };
    }

    const items = extractChomikFolderFiles(await listResp.text(), pageUrl);
    if (items.length === 0) {
        return { success: false, error: 'ChoMikujPlFolder: no items extracted from folder' };
    }
    return {
        success: true,
        title: decodeURIComponent(new URL(pageUrl).pathname.split('/').filter(Boolean).pop() ?? 'Chomikuj'),
        items,
    };
}
