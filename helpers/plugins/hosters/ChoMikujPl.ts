import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const AUDIO_EXT_RE = /\.(?:mp3|flac|m4a|ogg|opus|wav)$/i;

export function parseChoMikujFid(url: string): string | null {
    const m = /,(\d+)(?:[.,/]|$)/.exec(decodeURIComponent(url));
    return m?.[1] ?? null;
}

export function buildChoMikujStreamUrl(origin: string, fid: string, isAudio: boolean): string {
    if (isAudio) {
        return `${origin}/Audio.ashx?id=${fid}&type=2&tp=mp3`;
    }
    return `${origin}/Video.ashx?id=${fid}&type=1&ts=${Math.floor(Math.random() * 1_000_000_000)}&file=video&start=0`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const origin = new URL(ctx.url).origin;
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `${origin}/` };

    let fid = parseChoMikujFid(ctx.url);
    let pageUrl = ctx.url;
    if (!fid) {
        const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (resp.status === 404) {
            return { success: false, error: 'ChoMikujPl: file not found (HTTP 404)' };
        }
        if (!resp.ok) {
            return { success: false, error: `ChoMikujPl: HTTP ${resp.status}` };
        }
        pageUrl = resp.url || ctx.url;
        const html = await resp.text();
        const m = /id="fileDetails_(\d+)"/i.exec(html);
        fid = m?.[1] ?? null;
        if (!fid) {
            return { success: false, error: 'ChoMikujPl: could not determine file id' };
        }
    }

    const path = new URL(pageUrl).pathname;
    const isAudio = AUDIO_EXT_RE.test(path);
    const url = buildChoMikujStreamUrl(new URL(pageUrl).origin, fid, isAudio);
    return compact({
        success: true,
        url,
        name: path.split('/').pop(),
        referer: pageUrl,
        headers: { Referer: pageUrl, Cookie: 'cookiesAccepted=1' },
    });
}
