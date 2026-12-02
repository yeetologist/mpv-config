/**
 * RufoxRu resolver (files.rufox.ru, video.rufox.ru).
 * Port of JDownloader's hoster/RufoxRu.java:107-130: files links use the /download/<md5> path;
 * video links follow the /code/ page and build https://videos.rufox.ru/video/video_<id>.mp4.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function isRufoxFilesUrl(url: string): boolean {
    return /^https?:\/\/(?:www\.)?files\.rufox\.ru\/\?(?:Act=byCategory&)?k=[a-z0-9]+/i.test(url);
}

export function buildRufoxFilesUrl(url: string): string {
    if (isRufoxFilesUrl(url) && !url.includes('Act=byCategory')) {
        return url.replace('?k', '?Act=byCategory&k');
    }
    return url;
}

export function extractRufoxDownloadPath(html: string): string | null {
    return /"(\/download\/[a-z0-9]{32})"/.exec(html)?.[1] ?? null;
}

export function extractRufoxContinueUrl(html: string): string | null {
    return /"(https?:\/\/videos?\.rufox\.ru\/code\/[^<>"]+)"/.exec(html)?.[1] ?? null;
}

export function extractRufoxVideoId(html: string): string | null {
    return /video_([A-Za-z0-9]+)/.exec(html)?.[1] ?? null;
}

export function buildRufoxVideoUrl(videoId: string): string {
    return `https://videos.rufox.ru/video/video_${videoId}.mp4`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const pageUrl = buildRufoxFilesUrl(ctx.url);
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'RufoxRu: not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `RufoxRu: HTTP ${resp.status}` };
    }

    const finalUrl = resp.url || pageUrl;
    const html = await resp.text();

    if (isRufoxFilesUrl(pageUrl)) {
        if (!/class="fileName"/.test(html)) {
            return { success: false, error: 'RufoxRu: file not found' };
        }
        const path = extractRufoxDownloadPath(html);
        if (!path) {
            return { success: false, error: 'RufoxRu: download path not found' };
        }
        return {
            success: true,
            url: `http://files.rufox.ru${path}`,
            referer: finalUrl,
            headers: { Referer: finalUrl },
        };
    }

    if (finalUrl.includes('/error/notfound')) {
        return { success: false, error: 'RufoxRu: video not found' };
    }
    const continueUrl = extractRufoxContinueUrl(html);
    if (!continueUrl) {
        return { success: false, error: 'RufoxRu: continue URL not found' };
    }

    const contResp = await fetchWithTimeout(continueUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: finalUrl },
        timeoutMs: 15000,
    });
    if (!contResp.ok) {
        return { success: false, error: `RufoxRu: continue HTTP ${contResp.status}` };
    }
    const videoId = extractRufoxVideoId(await contResp.text());
    if (!videoId) {
        return { success: false, error: 'RufoxRu: video id not found' };
    }

    return {
        success: true,
        url: buildRufoxVideoUrl(videoId),
        referer: continueUrl,
        headers: { Referer: continueUrl },
    };
}
