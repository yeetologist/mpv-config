/**
 * VoeSxCrawler decrypter (141 domains).
 * Port of JDownloader's decrypter/VoeSxCrawler.java:
 * Unwraps VOE redirect/embed wrappers and chains directly into VoeSx hoster.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 12000,
    });
    const pageUrl = resp.ok ? resp.url || ctx.url : ctx.url;
    const html = resp.ok ? await resp.text() : '';
    const jsRedir = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/.exec(html);
    const target = jsRedir ? jsRedir[1] : pageUrl;
    return {
        success: true,
        items: [{ url: target, referer: pageUrl }],
    };
}
