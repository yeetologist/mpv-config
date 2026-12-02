/**
 * DefineBabeCom resolver. Port of JDownloader's hoster/DefineBabeCom.java: the first /player/get_video.php?q=<n>p link
 * on the page is the highest quality; otherwise the video id is read and /player/config.php?id= returns JSON with
 * video_alt_url or video_url.
 */
// JD-SYNC: hoster/DefineBabeCom.java:166-205
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function findDefineBabeQualityPath(html: string): string | null {
    return /\/player\/get_video\.php\?q=\d+p/.exec(html)?.[0] ?? null;
}

export function getDefineBabeVideoId(html: string): string | null {
    return (
        /video_id=(\d+)/.exec(html)?.[1] ??
        /id='comment_object_id' value="(\d+)"/.exec(html)?.[1] ??
        /'video_id'\s*:\s*(\d+)/.exec(html)?.[1] ??
        null
    );
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (resp.status === 404 || /Error with fetching video/.test(html)) {
        return { success: false, error: 'DefineBabeCom: video not found' };
    }
    if (/Please, call later\./.test(html)) {
        return { success: false, error: 'DefineBabeCom: server busy, try again later' };
    }
    let raw: unknown = findDefineBabeQualityPath(html);
    if (!raw) {
        const videoId = getDefineBabeVideoId(html);
        if (!videoId) return { success: false, error: 'DefineBabeCom: video id not found (plugin defect)' };
        const cfg = await fetchWithTimeout(new URL(`/player/config.php?id=${videoId}`, pageUrl).toString(), {
            jar: ctx.jar,
            headers: { Accept: 'application/json' },
            timeoutMs: 15000,
        });
        let entries: Record<string, unknown>;
        try {
            entries = (await cfg.json()) as Record<string, unknown>;
        } catch {
            return { success: false, error: 'DefineBabeCom: invalid player config (plugin defect)' };
        }
        raw = entries.video_alt_url || entries.video_url;
    }
    if (typeof raw !== 'string' || !raw)
        return { success: false, error: 'DefineBabeCom: no video URL (plugin defect)' };
    return { success: true, url: new URL(raw, pageUrl).toString(), referer: pageUrl, headers: { Referer: pageUrl } };
}
