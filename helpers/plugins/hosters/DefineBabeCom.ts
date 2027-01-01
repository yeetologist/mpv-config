import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

interface VideoConfig {
    video_alt_url?: unknown;
    video_url?: unknown;
}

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
        let entries: VideoConfig;
        try {
            entries = schema.read(
                await schema.response(cfg),
                schema.object({
                    video_alt_url: schema.optional(schema.unknown),
                    video_url: schema.optional(schema.unknown),
                }),
            );
        } catch {
            return { success: false, error: 'DefineBabeCom: invalid player config (plugin defect)' };
        }
        raw = entries.video_alt_url || entries.video_url;
    }
    if (typeof raw !== 'string' || !raw)
        return { success: false, error: 'DefineBabeCom: no video URL (plugin defect)' };
    return { success: true, url: new URL(raw, pageUrl).toString(), referer: pageUrl, headers: { Referer: pageUrl } };
}
