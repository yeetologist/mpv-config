/**
 * UflashTv resolver (uflash.tv/video/<id>). Port of JDownloader's hoster/UflashTv.java: the stream is either a
 * base64 `var x = "a..."` blob that must contain the video id, or the JSON `video_src` returned by POST /ajax/getvideo.
 */
// JD-SYNC: hoster/UflashTv.java:77-117

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function uflashBase64Source(html: string, fid: string): string | undefined {
    const raw = /var\s*[\w_]*\s*=\s*"(a.*?)"/.exec(html)?.[1];
    if (!raw) return undefined;
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    return decoded.includes(fid) && /^https?:\/\//.test(decoded) ? decoded : undefined;
}

export function uflashApiSource(json: string): string | undefined {
    try {
        const src = (JSON.parse(json) as { video_src?: unknown }).video_src;
        return typeof src === 'string' && src ? unescapeHtml(src) : undefined;
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /\/video\/(\d+)/.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'UflashTv: unrecognised URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const pageUrl = resp.url || ctx.url;
    if (resp.status === 404 || /\/error\/video_missing/i.test(pageUrl)) {
        return { success: false, error: 'UflashTv: video not found' };
    }
    if (!resp.ok) return { success: false, error: `UflashTv: HTTP ${resp.status}` };
    const html = await resp.text();
    if (/>\s*This is a private video/i.test(html)) {
        return { success: false, error: 'UflashTv: private video requires an account', auth_required: true };
    }

    let url = uflashBase64Source(html, fid);
    if (!url) {
        const api = await fetchWithTimeout(new URL('/ajax/getvideo', pageUrl).toString(), {
            method: 'POST',
            body: `vid=${fid}`,
            jar: ctx.jar,
            headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Referer: pageUrl },
            timeoutMs: 15000,
        });
        url = uflashApiSource(await api.text());
    }
    if (!url) return { success: false, error: 'UflashTv: video_src not found' };

    const title = /VIDEO \| ([^<>"]*?) \| UFLASH\.TV/.exec(html)?.[1];
    return {
        success: true,
        url,
        name: title ? `${unescapeHtml(title).trim()}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
