/**
 * SledujtetoCz resolver (sledujteto.cz).
 * Port of JDownloader's hoster/SledujtetoCz.java:147-173:
 * 1. read `init(<fileID>, '<fileServer>')` from the page
 * 2. POST {"params":{"id":<fileID>}} to <fileServer>/services/add-file-link
 * 3. play <fileServer>/player/index/sledujteto/<hash>
 * JD-SYNC: hoster/SledujtetoCz.java:147-173
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseSledujtetoInit(html: string): { id: string; server: string } | null {
    const m = /init\(\s*(\d+)\s*,\s*'(https?:\/\/[^/'\s]+)/.exec(html);
    if (!m) return null;
    return { id: m[1], server: m[2] };
}

export function parseSledujtetoHash(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { hash?: unknown };
        return typeof parsed.hash === 'string' && parsed.hash ? parsed.hash : null;
    } catch {
        return null;
    }
}

export function buildSledujtetoPlayerUrl(server: string, hash: string): string {
    return `${server}/player/index/sledujteto/${hash}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'SledujtetoCz: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `SledujtetoCz: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*Tento soubor již neexistuje/.test(html)) {
        return { success: false, error: 'SledujtetoCz: video offline or removed' };
    }

    const init = parseSledujtetoInit(html);
    if (!init) {
        return { success: false, error: 'SledujtetoCz: init(<id>, <server>) player config not found' };
    }

    const apiResp = await fetchWithTimeout(`${init.server}/services/add-file-link`, {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            ...headers,
            'Content-Type': 'application/json',
            Origin: new URL(pageUrl).origin,
            Referer: pageUrl,
        },
        body: JSON.stringify({ params: { id: Number(init.id) } }),
        timeoutMs: 15000,
    });
    if (!apiResp.ok) {
        return { success: false, error: `SledujtetoCz: add-file-link HTTP ${apiResp.status}` };
    }

    const hash = parseSledujtetoHash(await apiResp.text());
    if (!hash) {
        return { success: false, error: 'SledujtetoCz: hash missing from add-file-link response' };
    }

    return {
        success: true,
        url: buildSledujtetoPlayerUrl(init.server, hash),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
