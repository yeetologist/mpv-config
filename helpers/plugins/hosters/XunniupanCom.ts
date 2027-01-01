import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `XunniupanCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const ajaxM = /url\s*:\s*'([^']+)'\s*,\s*data\s*:\s*'(action=pc_\d+[^']*)'/i.exec(html);
    if (ajaxM) {
        const ajaxUrl = new URL(required(ajaxM[1]), pageUrl).toString();
        const postResp = await fetchWithTimeout(
            ajaxUrl,
            compact({
                method: 'POST',
                jar: ctx.jar,
                headers: {
                    ...headers,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-Requested-With': 'XMLHttpRequest',
                    Referer: pageUrl,
                },
                body: ajaxM[2],
                timeoutMs: 15000,
            }),
        );
        const body = await postResp.text();
        const urlM = /true\|(https?:\/\/[^\s"'<>]+)/i.exec(body);
        if (urlM) {
            return compact({ success: true, url: urlM[1], name: title, referer: pageUrl });
        }
    }

    return { success: false, error: 'XunniupanCom: unable to extract download URL' };
}
