/**
 * BuzzheavierCom resolver (buzzheavier.com, bzzhr.co, bzzhr.to, fuckingfast.net).
 * Port of JDownloader's hoster/BuzzheavierCom.java:
 * Sends HTMX request (`HX-Request: true`) to `<url>/download` and reads `Hx-Redirect` response header.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const cleanUrl = ctx.url.split('#')[0].replace(/\/download\/?$/, '');
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };

    // Fetch main page for title & cookies
    const pageResp = await fetchWithTimeout(cleanUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (pageResp.status === 404) {
        return { success: false, error: 'BuzzheavierCom: file not found (HTTP 404)' };
    }
    const html = pageResp.ok ? await pageResp.text() : '';
    const title = extractPageTitle(html);

    const dlEndpoint = `${cleanUrl}/download`;
    const dlResp = await fetchWithTimeout(dlEndpoint, {
        jar: ctx.jar,
        redirect: 'manual',
        headers: {
            ...headers,
            'HX-Request': 'true',
            'HX-Current-URL': cleanUrl,
            Referer: cleanUrl,
        },
        timeoutMs: 15000,
    });

    const hxRedir = dlResp.headers.get('hx-redirect') || dlResp.headers.get('location');
    if (hxRedir) {
        return {
            success: true,
            url: new URL(hxRedir, cleanUrl).toString(),
            name: title,
            referer: cleanUrl,
            headers: { Referer: cleanUrl },
        };
    }

    return { success: false, error: 'BuzzheavierCom: Hx-Redirect header not returned' };
}
