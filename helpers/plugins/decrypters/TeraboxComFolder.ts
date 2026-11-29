/**
 * TeraboxComFolder decrypter (11 domains: terabox.*, 1024tera.*, etc.).
 * Port of JDownloader's decrypter/TeraboxComFolder.java:
 * Queries `/share/list?app_id=250528&shorturl=<surl>&root=1` -> emits `.m3u8` of direct `dlink` items.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { extractTeraboxShortUrl } from '../hosters/TeraboxCom.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const surl = extractTeraboxShortUrl(ctx.url);
    if (!surl) {
        return { success: false, error: 'TeraboxComFolder: unsupported share URL' };
    }

    const origin = new URL(ctx.url).origin;
    const resp = await fetchWithTimeout(
        `${origin}/share/list?app_id=250528&shorturl=${encodeURIComponent(surl)}&root=1`,
        {
            jar: ctx.jar,
            headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json', Referer: ctx.url },
            timeoutMs: 15000,
        },
    );
    if (!resp.ok) {
        return { success: false, error: `TeraboxComFolder: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as {
        list?: Array<{ server_filename?: string; dlink?: string; isdir?: number }>;
    };
    const items: CrawlItem[] = [];
    for (const entry of json.list ?? []) {
        if (entry.isdir === 0 && entry.dlink) {
            items.push({ url: entry.dlink, name: entry.server_filename, referer: ctx.url });
        }
    }

    if (items.length === 0) {
        return {
            success: false,
            error:
                ctx.jar.size === 0
                    ? 'TeraboxComFolder: requires Terabox cookies (`ndus`) in cookies.txt'
                    : 'TeraboxComFolder: no files found in share',
            ...(ctx.jar.size === 0 ? { auth_required: true } : {}),
        };
    }
    return { success: true, title: `Terabox ${surl}`, items };
}
