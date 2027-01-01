import { extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'DepositFiles: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `DepositFiles: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const directM = /href=["'](https?:\/\/[^"']*depositfiles\.com\/auth-[^"']+)["']/i.exec(html);
    if (directM) {
        return compact({ success: true, url: directM[1], name: title, referer: pageUrl });
    }
    if (hasCaptchaChallenge(html) || /show_url\(\d+\)/i.test(html)) {
        return {
            success: false,
            error: 'DepositFiles: free download requires 60s wait & captcha (use AllDebrid)',
            captcha_required: true,
        };
    }
    return { success: false, error: 'DepositFiles: unable to extract free download link (use AllDebrid)' };
}
