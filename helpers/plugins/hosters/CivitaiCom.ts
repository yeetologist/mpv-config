/**
 * CivitaiCom resolver (civitai.com / civitai.red).
 * Port of JDownloader's hoster/CivitaiCom.java: anonymous pages embed the
 * tRPC `["image","get"]` payload inside `application/json`; JD uses its
 * `url`/`type`/`name` to build the image or video CDN URL, preferring the
 * `mantine-it6rft` original image when present.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const CDN_BASE = 'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/';
const IMAGE_RE = /\/images\/(\d+)/i;
const MODELS_RE = /\/api\/download\/models\/(\d+)/i;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function getString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

export interface CivitaiPageData {
    originalUrl: string | null;
    image: JsonRecord | null;
}

export function parseCivitaiEmbedded(html: string): CivitaiPageData {
    const originalUrl =
        /class="mantine-it6rft" src="(https?:\/\/image\.civitai\.com\/[^"]+\/original=true\/[^"]+)"/i.exec(html)?.[1] ??
        null;
    const raw = /type\s*=\s*"application\/json"[^>]*>(\{"props[\s\S]*?)<\/script>/i.exec(html)?.[1];
    if (!raw) return { originalUrl, image: null };

    try {
        const root = asRecord(JSON.parse(raw));
        const pageProps = asRecord(asRecord(root?.props)?.pageProps);
        const queries = asRecord(asRecord(pageProps?.trpcState)?.json)?.queries;
        if (!Array.isArray(queries)) return { originalUrl, image: null };
        for (const query of queries) {
            const q = asRecord(query);
            const queryKey = q?.queryKey;
            const first = Array.isArray(queryKey) ? queryKey[0] : null;
            if (Array.isArray(first) && first.includes('image') && first.includes('get')) {
                return { originalUrl, image: asRecord(asRecord(q?.state)?.data) };
            }
        }
    } catch {
        // Embedded JSON changed or was truncated.
    }
    return { originalUrl, image: null };
}

export function buildCivitaiMedia(html: string): { url: string; name?: string } | null {
    const { originalUrl, image } = parseCivitaiEmbedded(html);
    if (originalUrl) return { url: originalUrl };

    const type = getString(image?.type)?.toLowerCase();
    const cdnPath = getString(image?.url);
    if (!image || !type || !cdnPath) return null;

    const name = (getString(image.name) ?? 'media').replace(/\?token=.+/, '').trim();
    if (type === 'video') {
        return { url: `${CDN_BASE}${cdnPath}/optimized=true/${encodeURIComponent(name)}`, name };
    }
    const width = asRecord(image.metadata)?.width;
    if (typeof width !== 'number') return null;
    return { url: `${CDN_BASE}${cdnPath}/width=${width}/${encodeURIComponent(name)}`, name };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const contentUrl = ctx.url.replace('civitai.red/', 'civitai.com/');

    if (MODELS_RE.test(contentUrl)) {
        const resp = await fetchWithTimeout(contentUrl, {
            jar: ctx.jar,
            headers,
            redirect: 'manual',
            timeoutMs: 15000,
        });
        const location = resp.headers.get('location');
        if (!location) {
            return { success: false, error: `CivitaiCom: no redirect from models endpoint (HTTP ${resp.status})` };
        }
        return { success: true, url: new URL(location, contentUrl).toString(), referer: contentUrl };
    }

    if (!IMAGE_RE.test(contentUrl)) {
        return {
            success: false,
            error: 'CivitaiCom: unsupported URL (expected /images/<id> or /api/download/models/<id>)',
        };
    }

    const page = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'CivitaiCom: video not found (HTTP 404)' };
    }
    if (page.status === 503) {
        return { success: false, error: 'CivitaiCom: HTTP 503 service unavailable' };
    }
    if (!page.ok) {
        return { success: false, error: `CivitaiCom: HTTP ${page.status}` };
    }

    const pageUrl = page.url || contentUrl;
    const media = buildCivitaiMedia(await page.text());
    if (!media) {
        return { success: false, error: 'CivitaiCom: embedded image/get data not found' };
    }
    return {
        success: true,
        url: media.url,
        name: media.name,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
