/**
 * YuvutuCom resolver (yuvutu.com).
 * Port of JDownloader's hoster/YuvutuCom.java:51-131: the canonical modules.php view page
 * is fetched with the lang/warningcookie cookies (else the adult notice blocks the
 * player), and the video URL is the `file: "http..."` value in the page.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'http://www.yuvutu.com';

export function extractYuvutuId(url: string): string | null {
    return /(?:video\/|video_id=)(\d+)/i.exec(url)?.[1] ?? null;
}

/** JD-SYNC: YuvutuCom.java:89 */
export function extractYuvutuDllink(html: string): string | null {
    return /file\s*:\s*"(http[^"<>]+)/.exec(html)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = extractYuvutuId(ctx.url);
    if (!id) return { success: false, error: 'YuvutuCom: video id not found in URL' };

    const pageUrl = `${ORIGIN}/modules.php?name=Video&op=view&video_id=${id}`;
    const resp = await fetchWithTimeout(pageUrl, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Cookie: 'lang=english; warningcookie=viewed',
            Referer: `${ORIGIN}/`,
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404 || resp.status === 410) {
        return { success: false, error: `YuvutuCom: video not found (HTTP ${resp.status})` };
    }
    if (!resp.ok) return { success: false, error: `YuvutuCom: HTTP ${resp.status}` };

    const html = await resp.text();
    if (
        />The video you requested does not exist<|video_noexist\.png"/.test(html) ||
        />This video has been marked as private by the uploader\.<\/h2>/.test(html)
    ) {
        return { success: false, error: 'YuvutuCom: video not found or private' };
    }

    const url = extractYuvutuDllink(html);
    if (!url) return { success: false, error: 'YuvutuCom: player file URL not found' };

    return { success: true, url, name: `${id}.mp4`, referer: pageUrl, headers: { Referer: pageUrl } };
}
