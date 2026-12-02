/**
 * VxxxCom resolver (vxxx.com). Port of JDownloader's useAPI() flow (JD-SYNC hoster/VxxxCom.java:69-87 and
 * KernelVideoSharingComV2.java:1037-1140 status request, 1948-2019 renditions): the status comes from the JSON API
 * keyed by the cropped video id, the stream from /api/videofile.php. Missing API data falls back to the KVS page flow.
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { pickVideoFileRendition, playResult } from '../kvs_shared.ts';

interface VxxxVideo {
    status_id?: unknown;
    is_private?: unknown;
}

/** JD getAPICroppedVideoID(): the last three digits become 000. */
export function vxxxCroppedVideoId(videoId: string): string | undefined {
    return videoId.length > 3 ? `${videoId.slice(0, -3)}000` : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const u = new URL(ctx.url);
    const fuid = /(\d+)\/?$/.exec(u.pathname)?.[1];
    const cropped = fuid ? vxxxCroppedVideoId(fuid) : undefined;
    if (!fuid || !cropped) return kvsResolve(ctx);
    const headers = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Referer: ctx.url,
        'X-Requested-With': 'XMLHttpRequest',
    };
    const meta = await fetchWithTimeout(`${u.origin}/api/json/video/86400/0/${cropped}/${fuid}.json`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (meta.status === 404) return { success: false, error: `${ctx.entry.id}: video not found (HTTP 404)` };
    if (!meta.ok) return kvsResolve(ctx);
    const video = ((await meta.json().catch(() => undefined)) as { video?: VxxxVideo } | undefined)?.video;
    if (!video) return kvsResolve(ctx);
    if (String(video.status_id) !== '1') return { success: false, error: `${ctx.entry.id}: video offline` };
    if (Number(video.is_private) === 1) {
        return { success: false, error: `${ctx.entry.id}: private video`, auth_required: true };
    }
    const rend = await fetchWithTimeout(`${u.origin}/api/videofile.php?video_id=${fuid}&lifetime=8640000`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    const best = rend.ok ? pickVideoFileRendition(await rend.json().catch(() => undefined)) : undefined;
    return best ? playResult(ctx, best.url, ctx.url) : kvsResolve(ctx);
}
