import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

const OFFLINE_TEXT = '404 - Sorry, nothing found. But feel free to jerk off to one of these videos:';
const NONCE_RE =
    /action:[\r\n\t ]+'msv-get-sources',[\r\n\t ]+id:[\r\n\t ]+'([0-9]+)',[\r\n\t ]+nonce:[\r\n\t ]+'([0-9a-fA-F]+)'/;
const CDN_RE = /^https?:\/\/cdn[0-9]+\.hentaidude\.com\/index/;

export function extractHentaiDudeNonce(html: string): { id: string; nonce: string } | undefined {
    const m = NONCE_RE.exec(html);
    return m ? { id: required(m[1]), nonce: required(m[2]) } : undefined;
}

export function pickHentaiDudeCdnUrl(response: string): string | undefined {
    for (const m of response.replace(/\\\//g, '/').matchAll(/https?:\/\/[^\s"'<>\\]+/g)) {
        if (CDN_RE.test(m[0])) return m[0];
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'HentaiDudeCom: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `HentaiDudeCom: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const html = await page.text();
    if (html.includes(OFFLINE_TEXT)) return { success: false, error: 'HentaiDudeCom: video offline or removed' };

    const nonce = extractHentaiDudeNonce(html);
    if (!nonce) return { success: false, error: 'HentaiDudeCom: msv-get-sources nonce not found' };
    const ajax = await fetchWithTimeout(new URL('/wp-admin/admin-ajax.php', pageUrl).toString(), {
        jar: ctx.jar,
        method: 'POST',
        body: new URLSearchParams({ action: 'msv-get-sources', id: nonce.id, nonce: nonce.nonce }).toString(),
        headers: {
            Origin: 'https://hentaidude.com',
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Referer: pageUrl,
        },
        timeoutMs: 15000,
    });
    const cdn = pickHentaiDudeCdnUrl(await ajax.text());
    if (!cdn) return { success: false, error: 'HentaiDudeCom: no cdn source returned' };

    const head = await fetchWithTimeout(cdn, {
        jar: ctx.jar,
        method: 'HEAD',
        headers: { Referer: pageUrl, 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 10000,
    });
    if (!head.ok || /text|html/i.test(head.headers.get('content-type') ?? '')) {
        return { success: false, error: `HentaiDudeCom: source not downloadable (HTTP ${head.status})` };
    }
    const title = extractPageTitle(html)?.replace(/\s*[|-]\s*Hentaidude\.com\s*$/i, '');
    return compact({ success: true, url: cdn, name: title, referer: pageUrl, headers: { Referer: pageUrl } });
}
