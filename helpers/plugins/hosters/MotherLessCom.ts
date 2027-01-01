import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function parseMotherlessHtml(html: string): string | null {
    const addVarM = /addVariable\(\s*'file'\s*,\s*'(https?:\/\/[^']*?\.(?:flv|mp4))'/i.exec(html);
    if (addVarM?.[1]) return addVarM[1];
    const hdM = /(https?:\/\/[^/]+\.motherlessmedia\.com\/[^<>"]*?-720p\.(?:flv|mp4))"/i.exec(html);
    if (hdM?.[1]) return hdM[1];
    const mediaM = /(https?:\/\/[^/]+\.motherlessmedia\.com\/[^<>"]*?\.(?:flv|mp4))"/i.exec(html);
    if (mediaM?.[1]) return mediaM[1];
    const fileurlM = /__fileurl\s*=\s*['"](https?:\/\/[^"'<>]+)['"]/i.exec(html);
    if (fileurlM?.[1]) return fileurlM[1];
    const jsonM = /"file"\s*:\s*"(https?:\/\/[^"]+)"/i.exec(html);
    return jsonM?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'MotherLessCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MotherLessCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const fileUrl = parseMotherlessHtml(html);
    if (fileUrl) {
        return compact({
            success: true,
            url: fileUrl,
            name: title,
            referer: pageUrl,
            headers: { Referer: pageUrl },
        });
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return compact({ success: true, url: required(cands[0]).url, name: title, referer: pageUrl });
    }
    return { success: false, error: 'MotherLessCom: __fileurl not found' };
}
