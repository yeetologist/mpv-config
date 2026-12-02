/**
 * SextvxCom resolver (sextvx.com).
 * Port of JDownloader's hoster/SextvxCom.java:92-156: read the <source ... video/mp4> player URL,
 * then use its redirect Location (or body) as the final MP4 URL.
 */
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractSextvxFid(url: string): string | null {
    const embed = /\/embed\/(\d+)/i.exec(url);
    if (embed) return embed[1];
    const normal = /\/video\/(\d+)\//i.exec(url);
    return normal ? normal[1] : null;
}

export function isSextvxEmbedUrl(url: string): boolean {
    return /\/embed\/\d+/i.test(url);
}

export function extractSextvxSource(html: string): string | null {
    return /<source[^<>']+src=(?:"|')([^'"]+)[^>]*video\/mp4/i.exec(html)?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractSextvxFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'SextvxCom: video id not found in URL' };
    }

    const host = new URL(ctx.url).hostname;
    const pageUrl = isSextvxEmbedUrl(ctx.url) ? `https://www.${host.replace(/^www\./i, '')}/en/video/${fid}` : ctx.url;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `https://www.${host.replace(/^www\./i, '')}/` };
    const resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'SextvxCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `SextvxCom: HTTP ${resp.status}` };
    }

    const finalPage = resp.url || pageUrl;
    const html = await resp.text();
    if (/This video is no longer available/i.test(html) || /class="not-available"/.test(html)) {
        return { success: false, error: 'SextvxCom: video offline or removed' };
    }

    const source = extractSextvxSource(html);
    if (!source) {
        return { success: false, error: 'SextvxCom: player source not found' };
    }
    const sourceUrl = new URL(unescapeHtml(source), finalPage).toString();

    const sourceResp = await fetchWithTimeout(sourceUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: finalPage },
        redirect: 'manual',
        timeoutMs: 15000,
    });
    const location = sourceResp.headers.get('location');
    const url = location ? new URL(location, sourceUrl).toString() : (await sourceResp.text()).trim();

    if (!url?.startsWith('http') || url.length > 500) {
        return { success: false, error: 'SextvxCom: invalid final media URL' };
    }

    return {
        success: true,
        url,
        name: /<h1>([^<>]*?)<\/h1>/.exec(html)?.[1]?.trim(),
        referer: finalPage,
        headers: { Referer: finalPage },
    };
}
