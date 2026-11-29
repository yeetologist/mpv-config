/**
 * FastShareCz resolver (6 domains: fastshare.cloud, fastshare.live, fastshare.cz, fastshare.pl, netshare.cz, dinoshare.cz).
 * Port of JDownloader's hoster/FastShareCz.java:
 * Extracts direct link or `top.location.href = '...'` (fails fast on captcha/free limit).
 */
import { extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'FastShareCz: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `FastShareCz: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const topM = /top\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i.exec(html);
    if (topM) {
        return { success: true, url: topM[1], name: title, referer: pageUrl };
    }
    if (hasCaptchaChallenge(html) || /\/securimage_show\.php/i.test(html)) {
        return {
            success: false,
            error: 'FastShareCz: free download requires captcha (use AllDebrid)',
            captcha_required: true,
        };
    }

    return { success: false, error: 'FastShareCz: unable to extract direct link' };
}
