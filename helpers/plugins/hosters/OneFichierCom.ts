import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'OneFichierCom: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `OneFichierCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    if (/name=["']pass["']|password/i.test(html) && /<input[^>]+name=["']pass["']/i.test(html)) {
        return { success: false, error: 'OneFichierCom: file is password protected', password_required: true };
    }
    if (/You must wait\s+\d+\s+minutes/i.test(html)) {
        return { success: false, error: 'OneFichierCom: IP cooldown active (use AllDebrid)' };
    }

    const adzM = /name=["']adz["'][^>]*value=["']([^"']+)["']/i.exec(html);
    const body = new URLSearchParams({
        ...(adzM ? { adz: adzM[1] } : {}),
        dl_no_ssl: 'on',
        dlinline: 'on',
    });

    const postResp = await fetchWithTimeout(pageUrl, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: pageUrl,
        },
        body: body.toString(),
        timeoutMs: 15000,
    });
    const postHtml = await postResp.text();
    const dlM = /href=["'](https?:\/\/[a-z0-9-]+\.1fichier\.com\/[^"']+)["']/i.exec(postHtml);
    if (dlM) {
        return compact({
            success: true,
            url: unescapeHtml(required(dlM[1])),
            name: title,
            referer: pageUrl,
        });
    }

    return { success: false, error: 'OneFichierCom: unable to extract free download link (use AllDebrid)' };
}
