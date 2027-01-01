import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const cleanUrl = (ctx.url.split('#')[0] ?? ctx.url).replace(/\/download\/?$/, '');
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };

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
        return compact({
            success: true,
            url: new URL(hxRedir, cleanUrl).toString(),
            name: title,
            referer: cleanUrl,
            headers: { Referer: cleanUrl },
        });
    }

    return { success: false, error: 'BuzzheavierCom: Hx-Redirect header not returned' };
}
