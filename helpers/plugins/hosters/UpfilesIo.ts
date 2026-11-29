/**
 * UpfilesIo resolver (8 domains: upfiles.io, upfiles.com, upfiles.app, etc.).
 * Port of JDownloader's hoster/UpfilesIo.java:
 * Extracts direct download link or `/file/go` CSRF form token (fails fast on captcha).
 */
import { extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'UpfilesIo: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `UpfilesIo: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const directM = /href=["'](https?:\/\/[^"']+\/download\/[^"']+)["']/i.exec(html);
    if (directM) {
        return { success: true, url: unescapeHtml(directM[1]), name: title, referer: pageUrl };
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: 'UpfilesIo: captcha required', captcha_required: true };
    }

    const csrfM = /name=["']_csrfToken["'][^>]*value=["']([^"']+)["']/i.exec(html);
    const adFormM = /name=["']ad_form_data["'][^>]*value=["']([^"']+)["']/i.exec(html);
    if (csrfM && adFormM) {
        const goUrl = new URL('/file/go', pageUrl).toString();
        const postResp = await fetchWithTimeout(goUrl, {
            method: 'POST',
            jar: ctx.jar,
            headers: {
                ...headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-Requested-With': 'XMLHttpRequest',
                Referer: pageUrl,
            },
            body: new URLSearchParams({ _csrfToken: csrfM[1], ad_form_data: adFormM[1] }).toString(),
            timeoutMs: 15000,
        });
        if (postResp.ok) {
            const json = (await postResp.json()) as { status?: string; url?: string };
            if (json.url) {
                return { success: true, url: json.url, name: title, referer: pageUrl };
            }
        }
    }

    return { success: false, error: 'UpfilesIo: unable to extract download URL' };
}
