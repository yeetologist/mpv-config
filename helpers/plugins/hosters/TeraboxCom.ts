/**
 * TeraboxCom resolver (11 domains: terabox.*, 1024tera.*, 4funbox.*, mirrobox.*, nephobox.*).
 * Port of JDownloader's hoster/TeraboxCom.java:
 * Uses `/share/list` + cookie support (`cookies.txt` `ndus` cookie) to extract `dlink`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractTeraboxShortUrl(rawUrl: string): string | null {
    const m = /\/s\/([A-Za-z0-9_-]+)/.exec(rawUrl) ?? /[?&]surl=([A-Za-z0-9_-]+)/.exec(rawUrl);
    if (!m) return null;
    // Terabox share/list strips leading '1' from /s/1...
    return m[1].startsWith('1') && m[1].length > 15 ? m[1].slice(1) : m[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const surl = extractTeraboxShortUrl(ctx.url);
    if (!surl) {
        return { success: false, error: 'TeraboxCom: unsupported share URL' };
    }

    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: ctx.url,
        Accept: 'application/json',
    };

    const listUrl = `${origin}/share/list?app_id=250528&shorturl=${encodeURIComponent(surl)}&root=1`;
    const resp = await fetchWithTimeout(listUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `TeraboxCom: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as {
        errno?: number;
        list?: Array<{ server_filename?: string; dlink?: string; isdir?: number }>;
    };
    const file = (json.list ?? []).find((f) => f.dlink);
    if (file?.dlink) {
        return {
            success: true,
            url: file.dlink,
            name: file.server_filename,
            referer: ctx.url,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: ctx.url } : { Referer: ctx.url },
        };
    }

    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'TeraboxCom: dlink requires Terabox cookies (`ndus`) in cookies.txt',
            auth_required: true,
        };
    }
    return { success: false, error: `TeraboxCom: share list returned errno=${json.errno ?? 'unknown'}` };
}
