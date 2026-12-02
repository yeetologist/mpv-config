/**
 * FileskachatCom resolver (fileskachat.com).
 * Port of JDownloader's hoster/FileskachatCom.java: the direct link is not on
 * the page, JD builds `http://<host>/getfile/<fid>` from the URL id.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const FID_RE = /(\d+_[A-Fa-f0-9]{32})/;

export function buildFileskachatDllink(url: string): string | null {
    const match = FID_RE.exec(url);
    if (!match) return null;
    return `http://${new URL(url).host}/getfile/${match[1]}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const dllink = buildFileskachatDllink(ctx.url);
    if (!dllink) return { success: false, error: 'FileskachatCom: file id not found in URL' };

    const page = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (page.status === 404) {
        return { success: false, error: 'FileskachatCom: file not found (HTTP 404)' };
    }

    const pageUrl = page.url || ctx.url;
    return { success: true, url: dllink, referer: pageUrl, headers: { Referer: pageUrl } };
}
