/**
 * KrakenfilesCom resolver (krakenfiles.com).
 * Port of JDownloader's hoster/KrakenfilesCom.java:
 * Extracts `data-file-hash` + hidden `token` input, POSTs `/download/<hash>` -> JSON `{ status: "ok", url }`.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseKrakenfilesForm(html: string): { hash: string; token: string } | null {
    const hashM =
        /data-file-hash=["']([a-z0-9]+)["']/i.exec(html) ?? /action=["'][^"']*\/download\/([a-z0-9]+)["']/i.exec(html);
    const tokenM =
        /name=["']token["'][^>]*value=["']([^"']+)["']/i.exec(html) ??
        /value=["']([^"']+)["'][^>]*name=["']token["']/i.exec(html);
    if (!hashM || !tokenM) return null;
    return { hash: hashM[1], token: tokenM[1] };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'KrakenfilesCom: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `KrakenfilesCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const form = parseKrakenfilesForm(html);
    if (!form) {
        return { success: false, error: 'KrakenfilesCom: download token not found' };
    }

    const postResp = await fetchWithTimeout(`https://krakenfiles.com/download/${form.hash}`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            hash: form.hash,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: pageUrl,
        },
        body: new URLSearchParams({ token: form.token }).toString(),
        timeoutMs: 15000,
    });
    if (!postResp.ok) {
        return { success: false, error: `KrakenfilesCom: download POST HTTP ${postResp.status}` };
    }

    const json = (await postResp.json()) as { status?: string; url?: string };
    if (json.status === 'ok' && json.url) {
        return {
            success: true,
            url: json.url,
            name: title,
            referer: pageUrl,
            headers: { Referer: pageUrl },
        };
    }

    return { success: false, error: 'KrakenfilesCom: JSON response did not include download URL' };
}
