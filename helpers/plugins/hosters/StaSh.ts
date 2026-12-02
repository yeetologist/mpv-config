/**
 * StaSh resolver (sta.sh / DeviantArt stash).
 * Port of JDownloader's hoster/StaSh.java. The page determines the branch:
 * - download-file branch: `_api/download/file` (fallback `sta.sh/download`)
 * - media branch: `<script>"src":"…mp4"`, then `sta.sh/download`, then
 *   (mature content) the rendered preview image, else `og:image`.
 */
// JD-SYNC: hoster/StaSh.java:81-170, 213-238 (branch order, getDllink fallbacks)
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { decodeUnicodeEscapes } from '../../lib/unpack.ts';

const INVALID_LINKS_RE = /^https?:\/\/[^/]+\/(?:muro|writer|login)/i;
const OFFLINE_RE = /\/error-title-oops\.png\)|,target: \\'motionbooks\/|The page you wanted to visit doesn't exist/i;
const MATURE_RE = />Mature Content Filter</;

function absolute(raw: string, pageUrl: string): string {
    return new URL(unescapeHtml(decodeUnicodeEscapes(raw.trim())), pageUrl).toString();
}

/**
 * JD `getDllink()` (StaSh.java:213-238) plus the download-file branch at 113-126.
 * Returns null when the page is HTML-only or has no downloadable media.
 */
export function extractStashMediaUrl(html: string, pageUrl: string): string | null {
    const downloadBranch = /"label">\s*Download\s*</.test(html);
    if (downloadBranch) {
        const api = /"(https?:\/\/[^/]+\/_api\/download\/file[^"]+)"/.exec(html)?.[1];
        const direct = api ?? /"(https?:\/\/(?:www\.)?sta\.sh\/download\/[^<>"]*?)"/.exec(html)?.[1];
        if (direct) return absolute(direct, pageUrl);
        // JD falls through to getDllink() when the download branch has no direct URL.
    }

    if (/class="text">HTML download<\/span>/.test(html)) {
        // JD returns the HTML page itself; not playable media for mpv.
        return null;
    }

    const video = /"src":"(https?:[^<>"]*?mp4)"/.exec(html)?.[1];
    if (video) return absolute(video, pageUrl);
    const download = /"(https?:\/\/(?:www\.)?sta\.sh\/download\/[^<>"]*?)"/.exec(html)?.[1];
    if (download) return absolute(download, pageUrl);

    if (MATURE_RE.test(html)) {
        const sized = /data-gmiclass="ResViewSizer_img".*?src="(https?:\/\/[^<>"]*?)"/.exec(html)?.[1];
        if (sized) return absolute(sized, pageUrl);
        const collect = /<img collect_rid="\d+:\d+" src="(https?:\/\/[^"]+)"/.exec(html)?.[1];
        return collect ? absolute(collect, pageUrl) : null;
    }

    const ogImage = /(?:name|property)="og:image" content="(https?:\/\/[^<>"]*?)"/.exec(html)?.[1];
    return ogImage ? absolute(ogImage, pageUrl) : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (INVALID_LINKS_RE.test(ctx.url)) {
        return { success: false, error: 'StaSh: unsupported link (muro/writer/login)' };
    }
    if (/^https?:\/\/(?:www\.)?sta\.sh\/zip\//i.test(ctx.url)) {
        // JD uses a `directlink` property set by the Sta.sh crawler; a bare /zip/ URL has none.
        return { success: false, error: 'StaSh: zip download requires the crawler direct link' };
    }

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'StaSh: page not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `StaSh: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (OFFLINE_RE.test(html)) {
        return { success: false, error: 'StaSh: page not found or unsupported content' };
    }
    if (MATURE_RE.test(html)) {
        // JD cannot download mature content anonymously (StaSh.java:140-147, 258-260).
        return { success: false, error: 'StaSh: mature content requires an account', auth_required: true };
    }

    const mediaUrl = extractStashMediaUrl(html, pageUrl);
    if (!mediaUrl) {
        return { success: false, error: 'StaSh: no downloadable file found' };
    }
    const title = /(?:name|property)="og:title"[^>]*content="([^<>"]*?)"/.exec(html)?.[1];
    return {
        success: true,
        url: mediaUrl,
        name: title ? unescapeHtml(title).trim() : undefined,
        referer: pageUrl,
    };
}
