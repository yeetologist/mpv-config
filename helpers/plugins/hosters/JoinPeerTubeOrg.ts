/**
 * JoinPeerTubeOrg resolver (any PeerTube instance).
 * Port of JDownloader's hoster/JoinPeerTubeOrg.java:2238-2300: call /api/v1/videos/<id>,
 * prefer files[].fileDownloadUrl, else streamingPlaylists[].files[].fileDownloadUrl,
 * else the HLS playlistUrl.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractPeerTubeFid(url: string): string | null {
    return /\/(?:videos\/(?:watch|embed)|w)\/([\w+-]+)/.exec(url)?.[1] ?? null;
}

export function buildPeerTubeApiUrl(url: string, fid: string): string | null {
    try {
        return `https://${new URL(url).host}/api/v1/videos/${fid}`;
    } catch {
        return null;
    }
}

interface PeerTubeFile {
    fileDownloadUrl?: unknown;
}

interface PeerTubePlaylist {
    playlistUrl?: unknown;
    files?: PeerTubeFile[];
}

interface PeerTubeVideo {
    files?: PeerTubeFile[];
    streamingPlaylists?: PeerTubePlaylist[];
    error?: unknown;
    name?: unknown;
}

function httpUrl(value: unknown): string | null {
    return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

export function pickPeerTubeMedia(data: unknown): string | null {
    const root = data as PeerTubeVideo | null;
    const direct = httpUrl(root?.files?.[0]?.fileDownloadUrl);
    if (direct) return direct;

    let playlist: string | null = null;
    for (const pl of root?.streamingPlaylists ?? []) {
        playlist = httpUrl(pl.playlistUrl) ?? playlist;
        for (const file of pl.files ?? []) {
            const stream = httpUrl(file.fileDownloadUrl);
            if (stream) return stream;
        }
    }
    return playlist;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractPeerTubeFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'JoinPeerTubeOrg: could not extract video id from URL' };
    }
    const apiUrl = buildPeerTubeApiUrl(ctx.url, fid);
    if (!apiUrl) {
        return { success: false, error: 'JoinPeerTubeOrg: invalid instance URL' };
    }

    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' };
    const resp = await fetchWithTimeout(apiUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 400 || resp.status === 404) {
        return { success: false, error: 'JoinPeerTubeOrg: video not found' };
    }
    if (!resp.ok) {
        return { success: false, error: `JoinPeerTubeOrg: HTTP ${resp.status}` };
    }

    let data: PeerTubeVideo;
    try {
        data = JSON.parse(await resp.text()) as PeerTubeVideo;
    } catch {
        return { success: false, error: 'JoinPeerTubeOrg: invalid API JSON' };
    }
    if (typeof data.error === 'string' && /video not found/i.test(data.error)) {
        return { success: false, error: 'JoinPeerTubeOrg: video not found' };
    }

    const url = pickPeerTubeMedia(data);
    if (!url) {
        return { success: false, error: 'JoinPeerTubeOrg: API response has no download URL' };
    }

    return {
        success: true,
        url,
        name: typeof data.name === 'string' ? data.name : undefined,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
