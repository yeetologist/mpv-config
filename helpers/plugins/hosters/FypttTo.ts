/**
 * FypttTo resolver (fyptt.to). Port of JDownloader's hoster/FypttTo.java: the video page only links an embed
 * player (data-src-no-ap="...fileid=..."); the media URL (<source src> or player.setup file) is on that embed page.
 */
// JD-SYNC: hoster/FypttTo.java:111-120

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const EMBED_RE = /data-src-no-ap\s*=\s*"(.*?fileid=.*?)"/;
const MEDIA_RES = [/<source src\s*=\s*"(.*?)"/, /player\.setup\(\s*\{\s*file\s*:\s*"(.*?)"/];

function absolute(raw: string, baseUrl: string): string | undefined {
    try {
        return new URL(unescapeHtml(raw), baseUrl).toString();
    } catch {
        return undefined;
    }
}

export function findFypttEmbedUrl(html: string, baseUrl: string): string | undefined {
    const raw = EMBED_RE.exec(html)?.[1];
    return raw ? absolute(raw, baseUrl) : undefined;
}

export function findFypttMediaUrl(embedHtml: string, baseUrl: string): string | undefined {
    for (const re of MEDIA_RES) {
        const raw = re.exec(embedHtml)?.[1];
        if (raw) return absolute(raw, baseUrl);
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'FypttTo: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `FypttTo: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const embedUrl = findFypttEmbedUrl(await page.text(), pageUrl);
    if (!embedUrl) return { success: false, error: 'FypttTo: embed player not found' };

    const embed = await fetchWithTimeout(embedUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!embed.ok) return { success: false, error: `FypttTo: embed HTTP ${embed.status}` };
    const embedPage = embed.url || embedUrl;
    const mediaUrl = findFypttMediaUrl(await embed.text(), embedPage);
    if (!mediaUrl) return { success: false, error: 'FypttTo: no playable source found' };

    const slug = /\/\d+\/([a-z0-9-]+)\/?/i.exec(new URL(pageUrl).pathname)?.[1];
    return {
        success: true,
        url: mediaUrl,
        name: slug ? `${slug.replace(/-/g, ' ').trim()}.mp4` : undefined,
        referer: embedPage,
        headers: { Referer: embedPage },
    };
}
