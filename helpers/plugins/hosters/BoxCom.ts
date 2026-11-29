/**
 * BoxCom resolver (box.com, app.box.com).
 * Port of JDownloader's hoster/BoxCom.java:
 * Resolves shared `/s/<shareKey>` link via Box's `index.php?rm=box_download_shared_file` direct endpoint.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const shareM = /\/s\/([a-z0-9]+)/i.exec(ctx.url);
    if (!shareM) {
        return { success: false, error: 'BoxCom: unsupported URL (expected /s/<shareKey>)' };
    }

    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'BoxCom: shared file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `BoxCom: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const title = extractPageTitle(html);
    const fileIdM = /"typedID"\s*:\s*"f_(\d+)"|"fileID"\s*:\s*(\d+)/.exec(html);
    const fileId = fileIdM?.[1] || fileIdM?.[2];
    if (!fileId) {
        if (/Enter password/i.test(html)) {
            return { success: false, error: 'BoxCom: link is password protected', password_required: true };
        }
        return { success: false, error: 'BoxCom: file ID not found on shared page' };
    }

    const dlUrl = `https://app.box.com/index.php?rm=box_download_shared_file&shared_name=${encodeURIComponent(shareM[1])}&file_id=f_${fileId}`;
    return {
        success: true,
        url: dlUrl,
        name: title,
        referer: ctx.url,
        headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: ctx.url } : { Referer: ctx.url },
    };
}
