/**
 * VineCo resolver (vine.co).
 * Port of JDownloader's hoster/VineCo.java:94-121: vine.co is gone, JD reads the archived
 * post JSON at archive.vine.co/posts/<id>.json and downloads `videoUrl`.
 */
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractVineFid(url: string): string | null {
    return /\/v\/([A-Za-z0-9]+)/.exec(url)?.[1] ?? null;
}

export interface VinePost {
    url: string;
    description?: string;
}

/** JD-SYNC: VineCo.java:99-110 */
export function parseVinePost(json: string): VinePost | null {
    try {
        const parsed = JSON.parse(json) as { videoUrl?: unknown; description?: unknown };
        const raw = typeof parsed.videoUrl === 'string' ? parsed.videoUrl : '';
        const url = unescapeHtml(raw).replace(/\\\//g, '/').trim();
        if (!/^https?:\/\//i.test(url)) return null;
        const description = typeof parsed.description === 'string' ? unescapeHtml(parsed.description).trim() : '';
        return { url, description: description || undefined };
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVineFid(ctx.url);
    if (!fid) return { success: false, error: 'VineCo: video id not found in URL' };

    const apiUrl = `https://archive.vine.co/posts/${fid}.json`;
    const resp = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
        return { success: false, error: `VineCo: video not found (HTTP ${resp.status})` };
    }
    if (!resp.ok) return { success: false, error: `VineCo: HTTP ${resp.status}` };

    const post = parseVinePost(await resp.text());
    if (!post) return { success: false, error: 'VineCo: videoUrl missing from archive JSON' };

    const name = post.description ? `${post.description}.mp4` : `${fid}.mp4`;
    return { success: true, url: post.url, name, referer: apiUrl, headers: { Referer: apiUrl } };
}
