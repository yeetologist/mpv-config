/**
 * File2btcCom resolver (file2btc.com).
 * Port of JDownloader's hoster/File2btcCom.java: the free page exposes a
 * `use <a href=...=` base URL; JD then POSTs `hash=<fid>` to
 * `/commands/download.php` and appends the response token to that base.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractFile2btcFid(url: string): string | null {
    return /\/file\.([A-Za-z0-9]+)/.exec(url)?.[1] ?? null;
}

export function parseFile2btcBase(html: string): string | null {
    return /use <a href=["']?(https?:\/\/[^<>"']+=)/i.exec(html)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractFile2btcFid(ctx.url);
    if (!fid) return { success: false, error: 'File2btcCom: file id not found in URL' };

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'File2btcCom: file not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `File2btcCom: HTTP ${page.status}` };
    }

    const pageUrl = page.url || ctx.url;
    const html = await page.text();
    if (html.trim().toLowerCase() === 'file not found') {
        return { success: false, error: 'File2btcCom: file not found' };
    }
    if (/color='orange'><b>\s*Premium Only\s*<\/b>/i.test(html)) {
        return { success: false, error: 'File2btcCom: premium only', auth_required: true };
    }

    const base = parseFile2btcBase(html);
    if (!base) {
        return { success: false, error: 'File2btcCom: free download base URL not found' };
    }

    const tokenResp = await fetchWithTimeout(new URL('/commands/download.php', pageUrl).toString(), {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            ...headers,
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: pageUrl,
        },
        body: `hash=${encodeURIComponent(fid)}`,
        timeoutMs: 15000,
    });
    if (!tokenResp.ok) {
        return { success: false, error: `File2btcCom: download.php HTTP ${tokenResp.status}` };
    }
    const token = (await tokenResp.text()).trim();
    if (!token) {
        return { success: false, error: 'File2btcCom: empty download token' };
    }

    return {
        success: true,
        url: `${base}${token}`,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
