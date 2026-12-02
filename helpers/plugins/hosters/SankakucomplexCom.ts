/**
 * SankakucomplexCom hoster (sankakucomplex.com).
 * Port of JDownloader's hoster/SankakucomplexCom.java. JD prefers the Sankaku API for
 * normal post ids (`/v2/posts?tags=id_range:<id>`) and reads `file_url`; only 32-hex ids
 * fall back to the website flow, whose download-link order is Original -> Save this file ->
 * LAST `Post.prepare_download` (first is a sample) -> og:image.
 */
// JD-SYNC: hoster/SankakucomplexCom.java:225-355 (website), 368-465 (API), 512-528 (referer)
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const API_URL = 'https://sankakuapi.com/v2/posts';
const WEBSITE_HOST = 'chan.sankakucomplex.com';
const FILE_ID_RE = /\/(?:[a-z]{2}\/)?(?:post\/show|posts)\/([A-Za-z0-9]+)/i;
const HEX_FILE_ID_RE = /^[A-Fa-f0-9]{32}$/;
const PREMIUM_RE = />\s*(?:You lack the access rights required to view this content|Nothing is visible to you here)/;

export interface SankakuApiPost {
    kind: 'ok' | 'notfound' | 'accountRequired';
    directUrl?: string;
    ext?: string;
    premiumOnly?: boolean;
}

/** Interprets one `/v2/posts` response (`SankakucomplexCom.java:382-428`). */
export function parseSankakuApiPost(raw: string, fileId: string): SankakuApiPost | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!Array.isArray(parsed)) {
        if (parsed && typeof parsed === 'object') {
            const code = (parsed as { code?: string }).code;
            if (code === 'snackbar__content-belongs-to-premium-client') {
                return { kind: 'accountRequired' };
            }
            return { kind: 'notfound' };
        }
        return null;
    }
    if (parsed.length === 0) return { kind: 'notfound' };
    const item = parsed[0] as {
        id?: string | number;
        file_url?: string;
        file_ext?: string;
        is_premium?: boolean;
    };
    if (!item || String(item.id ?? '') !== fileId) return { kind: 'notfound' };
    return {
        kind: 'ok',
        directUrl: item.file_url || undefined,
        ext: item.file_ext || undefined,
        premiumOnly: item.is_premium === true,
    };
}

/** Website download link in JD priority order (`SankakucomplexCom.java:289-305`). */
export function extractSankakuWebsiteUrl(html: string, pageUrl: string): string | null {
    const candidates: Array<string | undefined> = [];
    candidates.push(/Original:\s*(?:<\/span>\s*)?<a[^>]*href="(\/\/[^<>"]*?)"/.exec(html)?.[1]);
    candidates.push(/<a href="(\/\/[^<>"]*?)">\s*Save this file/.exec(html)?.[1]);
    const prepared = Array.from(html.matchAll(/Post\.prepare_download\(&#39;(\/\/[^"<>]+)&#39;,/g));
    candidates.push(prepared.at(-1)?.[1]);
    candidates.push(/<meta content="(\/\/[^"]+)" property=og:image>/.exec(html)?.[1]);

    const raw = candidates.find((value) => value !== undefined);
    if (!raw) return null;
    try {
        return new URL(unescapeHtml(raw), pageUrl).toString();
    } catch {
        return null;
    }
}

function extractFileId(rawUrl: string): string | null {
    try {
        return FILE_ID_RE.exec(new URL(rawUrl).pathname)?.[1] ?? null;
    } catch {
        return null;
    }
}

function nameFor(fileId: string, ext?: string): string {
    return ext ? `${fileId}.${ext}` : fileId;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fileId = extractFileId(ctx.url);
    if (!fileId) {
        return { success: false, error: 'SankakucomplexCom: unsupported URL' };
    }
    const pageUrl = `https://${WEBSITE_HOST}/posts/${fileId}`;

    if (HEX_FILE_ID_RE.test(fileId)) {
        return resolveWebsite(ctx, fileId, pageUrl);
    }

    const apiUrl = `${API_URL}?lang=en&page=1&limit=1&tags=id_range:${encodeURIComponent(fileId)}`;
    const resp = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Origin: 'https://www.sankakucomplex.com',
            Referer: 'https://www.sankakucomplex.com/',
            Accept: 'application/json, text/plain, */*',
        },
        timeoutMs: 15000,
    });
    if (resp.status === 400 || resp.status === 404) {
        return { success: false, error: 'SankakucomplexCom: post not found' };
    }
    if (resp.status === 429) {
        return { success: false, error: 'SankakucomplexCom: account required (API rate limit)', auth_required: true };
    }
    if (!resp.ok) {
        return { success: false, error: `SankakucomplexCom: HTTP ${resp.status}` };
    }
    const post = parseSankakuApiPost(await resp.text(), fileId);
    if (!post) {
        return { success: false, error: 'SankakucomplexCom: invalid API response' };
    }
    if (post.kind === 'notfound') {
        return { success: false, error: 'SankakucomplexCom: post not found' };
    }
    if (post.kind === 'accountRequired' || post.premiumOnly) {
        return { success: false, error: 'SankakucomplexCom: account required', auth_required: true };
    }
    if (!post.directUrl) {
        return { success: false, error: 'SankakucomplexCom: no file URL in API response' };
    }
    return {
        success: true,
        url: post.directUrl,
        name: nameFor(fileId, post.ext),
        // JD deliberately sends no referer to avoid the dummy-image redirect.
        headers: { Referer: '' },
    };
}

async function resolveWebsite(ctx: PluginContext, fileId: string, pageUrl: string): Promise<HosterResult> {
    const resp = await fetchWithTimeout(pageUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'SankakucomplexCom: post not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `SankakucomplexCom: HTTP ${resp.status}` };
    }
    const finalUrl = resp.url || pageUrl;
    const html = await resp.text();
    if (/<title>\s*404: Page Not Found\s*</.test(html)) {
        return { success: false, error: 'SankakucomplexCom: post not found' };
    }
    if (finalUrl.includes('login.sankakucomplex.com')) {
        return { success: false, error: 'SankakucomplexCom: account required', auth_required: true };
    }
    if (PREMIUM_RE.test(html)) {
        return {
            success: false,
            error: 'SankakucomplexCom: premium or logged-in account required',
            auth_required: true,
        };
    }
    const url = extractSankakuWebsiteUrl(html, finalUrl);
    if (!url) {
        return { success: false, error: 'SankakucomplexCom: no downloadable file found' };
    }
    const ext = /\.([A-Za-z0-9]{1,5})(?:[?#]|$)/.exec(new URL(url).pathname)?.[1];
    return {
        success: true,
        url,
        name: nameFor(fileId, ext),
        headers: { Referer: '' },
    };
}
