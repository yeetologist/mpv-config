/**
 * OtakuAttitudeNetCrawler decrypter (otaku-attitude.net).
 * Port of JDownloader's decrypter/OtakuAttitudeNetCrawler.java: the download rows only
 * expose numeric ids, so the plugin builds `/launch-download-1-<contentID>-ddl-<downloadID>.html`
 * URLs for every video entry. Bonus rows (subtitles packed as archives) are emitted first,
 * mirroring JD's order.
 */
// JD-SYNC: decrypter/OtakuAttitudeNetCrawler.java:99-174, 184-186 (contentID/downloadID -> launch-download url)
import { extractPageTitle, looksOffline } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const CONTENT_ID_RE = /class="fiche_id"[^>]*>(\d+)<\/span>/;
const TITLE_RE = /<h1 itemprop="name">([^<]+)<a/;
const DOWNLOAD_ID_RE = /class="download(?: cell_impaire)?" id="(\d+)"/g;
const BONUS_ROW_RE = /<tr class="download cell_impaire bonus"[\s\S]*?class="cell cell_bonus">\d+ fois<\/td>/g;
const BONUS_ID_RE = /id="(\d+)"/;
const BONUS_NAME_RE = /class="cell cell_bonus"[^>]*>([^<]+)<\/td>/;
const RESOLUTION_RE = /class="cell">(\d+×\d+)px<\/td>/g;

/** Direct download URL builder (`OtakuAttitudeNetCrawler.java:184-186`). */
export function buildOtakuDownloadUrl(contentId: string, downloadId: string): string {
    return `/launch-download-1-${contentId}-ddl-${downloadId}.html`;
}

function absolute(raw: string, pageUrl: string): string | null {
    try {
        return new URL(raw, pageUrl).toString();
    } catch {
        return null;
    }
}

/** All download links of a series page, in JD order (bonus rows first, then videos). */
export function parseOtakuDownloadUrls(html: string, pageUrl: string): CrawlItem[] {
    const contentId = CONTENT_ID_RE.exec(html)?.[1];
    if (!contentId) return [];
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    const push = (downloadId: string, name?: string): void => {
        const abs = absolute(buildOtakuDownloadUrl(contentId, downloadId), pageUrl);
        if (!abs || seen.has(abs)) return;
        seen.add(abs);
        items.push({ url: abs, name, referer: pageUrl });
    };

    // Subtitles packed as .rar/.zip archives (`OtakuAttitudeNetCrawler.java:136-156`).
    let filenameBase: string | null = null;
    for (const row of html.matchAll(BONUS_ROW_RE)) {
        const downloadId = BONUS_ID_RE.exec(row[0])?.[1];
        if (!downloadId) continue;
        const rawName = BONUS_NAME_RE.exec(row[0])?.[1];
        const name = rawName ? unescapeHtml(rawName).trim() : undefined;
        if (filenameBase === null && name?.includes('_')) {
            filenameBase = name.split('_')[0];
        }
        push(downloadId, name);
    }

    // Video clips (`OtakuAttitudeNetCrawler.java:157-174`).
    const downloadIds = Array.from(html.matchAll(DOWNLOAD_ID_RE), (m) => m[1]);
    const resolutions = Array.from(html.matchAll(RESOLUTION_RE), (m) => m[1]);
    const title = TITLE_RE.exec(html)?.[1];
    const padLength = Math.max(1, String(Math.max(downloadIds.length - 1, 0)).length);
    for (let i = 0; i < downloadIds.length; i++) {
        const formatted = downloadIds[i].padStart(padLength, '0');
        const quality = resolutions.length === downloadIds.length && resolutions[i].includes('720') ? '_[HD]' : '';
        let name: string | undefined;
        if (filenameBase && title) {
            name = `${filenameBase}_${title}_-_${formatted}${quality}.mp4`;
        } else if (filenameBase) {
            name = `${filenameBase}_-_${formatted}${quality}.mp4`;
        } else if (title) {
            name = `${title}_${formatted}.mp4`;
        }
        push(downloadIds[i], name);
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'OtakuAttitudeNetCrawler: page not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `OtakuAttitudeNetCrawler: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const items = parseOtakuDownloadUrls(html, pageUrl);
    if (items.length === 0) {
        if (looksOffline(html)) {
            return { success: false, error: 'OtakuAttitudeNetCrawler: page offline or removed' };
        }
        return { success: false, error: 'OtakuAttitudeNetCrawler: no downloads found' };
    }
    const title = TITLE_RE.exec(html)?.[1] ?? (extractPageTitle(html) || ctx.entry.id);
    return { success: true, title, items };
}
