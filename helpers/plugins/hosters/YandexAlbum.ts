/**
 * YandexAlbum resolver (yadi.sk/a/<album>/<item> public album items).
 * Port of JDownloader's hoster/YandexAlbum.java: the album item page leads to the
 * "album-models" XHR (`_m=do-get-resource-url`) which returns the direct `file` URL.
 * That call needs an anonymous `sk` session token from `/auth/status`; the page JSON
 * pre-pass JD does first only covers the simple case, the XHR is JD's video path.
 */
// JD-SYNC: hoster/YandexAlbum.java:74-84 (page + public_key), 204-228 (sk + album-models + file)
import { extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ALBUM_MODELS_URL = 'https://disk.yandex.ru/album-models/?_m=do-get-resource-url';
/** Browser version JD sends (YandexAlbum.VERSION_YANDEX_PHOTO_ALBUMS). */
const CLIENT_VERSION = '77.3';

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** PluginJSonUtils.getJsonValue equivalent: reads one string value without a full JSON parse. */
export function extractYandexJsonString(text: string, key: string): string | null {
    const re = new RegExp(`"${escapeRegExp(key)}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);
    const m = re.exec(text);
    if (!m) return null;
    try {
        return JSON.parse(`"${m[1]}"`) as string;
    } catch {
        return m[1];
    }
}

/** Trailing item id of the album URL (YandexAlbum.albumGetID). */
export function buildYandexAlbumItemId(rawUrl: string): string | null {
    let path: string;
    try {
        path = new URL(rawUrl).pathname;
    } catch {
        return null;
    }
    const m = /([a-f0-9]{24,})$/.exec(path);
    return m ? m[1] : null;
}

/** Resource id posted to album-models (YandexAlbum.albumGetID0). */
export function buildYandexAlbumResourceId(publicKey: string, itemId: string): string {
    return `/album/${publicKey}:${itemId}`;
}

/** `file` values are protocol-relative; JD prepends `http:` (YandexAlbum.java:222-228). */
export function normalizeYandexAlbumFileUrl(file: string): string | null {
    const cleaned = file.replace(/\\\//g, '/').trim();
    if (cleaned.startsWith('//')) return `http:${cleaned}`;
    if (/^https?:\/\//i.test(cleaned)) return cleaned;
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.5',
    };

    const pageResp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (pageResp.status === 404) {
        return { success: false, error: 'YandexAlbum: album item not found (HTTP 404)' };
    }
    if (!pageResp.ok) {
        return { success: false, error: `YandexAlbum: HTTP ${pageResp.status} ${pageResp.statusText}` };
    }

    const pageUrl = pageResp.url || ctx.url;
    const html = await pageResp.text();

    const publicKey = extractYandexJsonString(html, 'public_key');
    const itemId = buildYandexAlbumItemId(ctx.url);
    if (!publicKey || !itemId) {
        return { success: false, error: 'YandexAlbum: could not determine album public_key/item id' };
    }

    const statusUrl = `https://disk.yandex.ru/auth/status?urlOrigin=${encodeURIComponent(pageUrl)}&source=album_web_signin`;
    const statusResp = await fetchWithTimeout(statusUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const sk = statusResp.ok ? extractYandexJsonString(await statusResp.text(), 'sk') : null;
    if (!sk) {
        return { success: false, error: 'YandexAlbum: failed to obtain anonymous sk token' };
    }

    const body = new URLSearchParams({
        '_model.0': 'do-get-resource-url',
        'id.0': buildYandexAlbumResourceId(publicKey, itemId),
        idClient: `undefined${Date.now()}`,
        version: CLIENT_VERSION,
        sk,
    }).toString();

    const apiResp = await fetchWithTimeout(ALBUM_MODELS_URL, {
        method: 'POST',
        jar: ctx.jar,
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        timeoutMs: 15000,
    });
    const apiText = apiResp.ok ? await apiResp.text() : '';
    const file = extractYandexJsonString(apiText, 'file');
    const direct = file ? normalizeYandexAlbumFileUrl(file) : null;
    if (!direct) {
        return { success: false, error: `YandexAlbum: album-models returned no file url (HTTP ${apiResp.status})` };
    }

    const outHeaders: Record<string, string> = { Referer: pageUrl };
    if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();
    return { success: true, url: direct, name: extractPageTitle(html), referer: pageUrl, headers: outHeaders };
}
