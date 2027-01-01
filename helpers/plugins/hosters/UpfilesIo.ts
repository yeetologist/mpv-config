import { extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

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
        return compact({ success: true, url: unescapeHtml(required(directM[1])), name: title, referer: pageUrl });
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
            body: new URLSearchParams({
                _csrfToken: required(csrfM[1]),
                ad_form_data: required(adFormM[1]),
            }).toString(),
            timeoutMs: 15000,
        });
        if (postResp.ok) {
            const json = schema.read(
                await schema.response(postResp),
                schema.object({ status: schema.optional(schema.text), url: schema.optional(schema.text) }),
            );
            if (json.url) {
                return compact({ success: true, url: json.url, name: title, referer: pageUrl });
            }
        }
    }

    return { success: false, error: 'UpfilesIo: unable to extract download URL' };
}
