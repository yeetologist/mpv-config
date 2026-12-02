/**
 * YourUploadCom resolver (yourupload.com / yucache.net).
 * Port of JDownloader's hoster/YourUploadCom.java:152-168: /watch/<id> and /embed/<id>
 * lead to a /download?file=<id> page whose `data-url` is the final (token) URL.
 */
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractYourUploadFid(url: string): string | null {
    const m = /\/(?:watch|embed)\/([A-Za-z0-9]+)/i.exec(url) ?? /\/download\?file=(\d+)/i.exec(url);
    return m?.[1] ?? null;
}

/** JD-SYNC: YourUploadCom.java:158 */
export function extractYourUploadNext(html: string): string | null {
    return /(\/download\?file=\d+)/.exec(html)?.[1] ?? null;
}

/** JD-SYNC: YourUploadCom.java:164-168 */
export function extractYourUploadDataUrl(html: string): string | null {
    const raw = /data-url="([^"]+)"/i.exec(html)?.[1];
    if (!raw) return null;
    const url = unescapeHtml(raw).trim();
    return /^https?:\/\//i.test(url) || url.startsWith('/') ? url : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractYourUploadFid(ctx.url);
    if (!fid) return { success: false, error: 'YourUploadCom: file id not found in URL' };

    let host = 'www.yourupload.com';
    try {
        host = new URL(ctx.url).host;
    } catch {
        // keep default
    }

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const isDownloadPage = /\/download\?file=\d+/i.test(ctx.url);
    let downloadUrl = ctx.url;

    if (!isDownloadPage) {
        const contentUrl = `https://${host}/watch/${fid}`;
        const watch = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (watch.status === 404) return { success: false, error: 'YourUploadCom: file not found (HTTP 404)' };
        if (!watch.ok) return { success: false, error: `YourUploadCom: HTTP ${watch.status}` };
        const pageUrl = watch.url || contentUrl;
        const next = extractYourUploadNext(await watch.text());
        if (!next) return { success: false, error: 'YourUploadCom: /download step not found on watch page' };
        downloadUrl = new URL(next, pageUrl).toString();
    }

    const download = await fetchWithTimeout(downloadUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: `https://${host}/watch/${fid}` },
        timeoutMs: 15000,
    });
    if (download.status === 404) return { success: false, error: 'YourUploadCom: file not found (HTTP 404)' };
    if (!download.ok) return { success: false, error: `YourUploadCom: HTTP ${download.status}` };

    const pageUrl = download.url || downloadUrl;
    const dllink = extractYourUploadDataUrl(await download.text());
    if (!dllink) return { success: false, error: 'YourUploadCom: data-url missing on download page' };

    const url = new URL(dllink, pageUrl).toString();
    return { success: true, url, name: `${fid}.mp4`, referer: pageUrl, headers: { Referer: pageUrl } };
}
