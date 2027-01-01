import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'GigafileNu: file not found or expired (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `GigafileNu: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const fileIdM = /var\s+file\s*=\s*["']([^"']+)["']/.exec(html) ?? /\/([0-9]+-[a-f0-9]+)/i.exec(pageUrl);
    if (!fileIdM) {
        return { success: false, error: 'GigafileNu: file ID not found (may be expired)' };
    }

    const origin = new URL(pageUrl).origin;
    const dlUrl = `${origin}/download.php?file=${encodeURIComponent(required(fileIdM[1]))}`;
    return compact({
        success: true,
        url: dlUrl,
        name: title || fileIdM[1],
        referer: pageUrl,
        headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
    });
}
