/**
 * RecTubeCom resolver (rec-tube.com).
 * Port of JDownloader's hoster/RecTubeCom.java:87-132: watch page -> /embed/<fid>/ -> `var id`
 * -> /file/<id>/ redirect Location is the final download URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'https://rec-tube.com';

export function extractRecTubeFid(url: string): string | null {
    return /\/watch\/(\d+)/.exec(url)?.[1] ?? null;
}

export function extractRecTubeFileId(html: string): string | null {
    return /var id\s*?=\s*?"(\d+)"/.exec(html)?.[1] ?? null;
}

export function buildRecTubeEmbedUrl(fid: string): string {
    return `${ORIGIN}/embed/${fid}/`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractRecTubeFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'RecTubeCom: video id not found in URL' };
    }

    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `${ORIGIN}/` };
    const watch = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (watch.status === 404) {
        return { success: false, error: 'RecTubeCom: video not found (HTTP 404)' };
    }
    if (/http-equiv="refresh"/i.test(await watch.text())) {
        return { success: false, error: 'RecTubeCom: video offline or removed' };
    }

    const embedUrl = buildRecTubeEmbedUrl(fid);
    const embed = await fetchWithTimeout(embedUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const embedHtml = await embed.text();
    if (embedHtml.length <= 100 || /You have reached your daily view limit/i.test(embedHtml)) {
        return { success: false, error: 'RecTubeCom: IP blocked (daily view limit)' };
    }
    if (embed.status === 404) {
        return { success: false, error: 'RecTubeCom: embed not found (HTTP 404)' };
    }

    const fileId = extractRecTubeFileId(embedHtml);
    if (!fileId) {
        return { success: false, error: 'RecTubeCom: file id not found on embed page' };
    }

    const fileUrl = `${ORIGIN}/file/${fileId}/`;
    const fileResp = await fetchWithTimeout(fileUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: embedUrl },
        redirect: 'manual',
        timeoutMs: 15000,
    });
    const location = fileResp.headers.get('location');
    if (!location) {
        return { success: false, error: 'RecTubeCom: download redirect missing' };
    }

    const url = new URL(location, fileUrl).toString();
    return { success: true, url, name: `${fid}.mp4`, referer: embedUrl, headers: { Referer: embedUrl } };
}
