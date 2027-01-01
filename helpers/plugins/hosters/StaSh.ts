import { compact } from '../../lib/compact.ts';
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

export function extractStashMediaUrl(html: string, pageUrl: string): string | null {
    const downloadBranch = /"label">\s*Download\s*</.test(html);
    if (downloadBranch) {
        const api = /"(https?:\/\/[^/]+\/_api\/download\/file[^"]+)"/.exec(html)?.[1];
        const direct = api ?? /"(https?:\/\/(?:www\.)?sta\.sh\/download\/[^<>"]*?)"/.exec(html)?.[1];
        if (direct) return absolute(direct, pageUrl);
    }

    if (/class="text">HTML download<\/span>/.test(html)) {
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
        return { success: false, error: 'StaSh: mature content requires an account', auth_required: true };
    }

    const mediaUrl = extractStashMediaUrl(html, pageUrl);
    if (!mediaUrl) {
        return { success: false, error: 'StaSh: no downloadable file found' };
    }
    const title = /(?:name|property)="og:title"[^>]*content="([^<>"]*?)"/.exec(html)?.[1];
    return compact({
        success: true,
        url: mediaUrl,
        name: title ? unescapeHtml(title).trim() : undefined,
        referer: pageUrl,
    });
}
