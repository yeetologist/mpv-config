/**
 * VscoCoCrawler decrypter (vsco.co profiles, /<user>/media/<id>, /<user>/grid/<n>).
 * Port of JDownloader's decrypter/VscoCoCrawler.java: the page ships a
 * `window.__PRELOADED_STATE__` JSON blob (entities/medias/sites) and the profile grid
 * paginates through /api/3.0/medias/profile using the token from users.currentUser.tkn.
 * Only video media is emitted (JD also adds images; mpv cannot play those).
 */
// JD-SYNC: decrypter/VscoCoCrawler.java:107-277 (state, single media, profile + pagination), 280-359 (media fields)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const STATE_RE = /window\.__PRELOADED_STATE__ = (\{.*?\})<\/script>/s;
const SINGLE_MEDIA_RE = /^\/([\w-]+)(?:\/(?:media|video)\/([a-f0-9-]{24,}))?/i;
const PAGE_SIZE = 14;
const MAX_PAGES = 100;

type JsonObject = Record<string, unknown>;

interface VscoMedia {
    id?: string;
    _id?: string;
    isVideo?: boolean;
    is_video?: boolean;
    playbackUrl?: string;
    playback_url?: string;
    videoUrl?: string;
    video_url?: string;
}

function walk(root: unknown, path: Array<string | number>): unknown {
    let cur: unknown = root;
    for (const key of path) {
        if (!cur || typeof cur !== 'object') return undefined;
        cur = (cur as JsonObject)[String(key)];
    }
    return cur;
}

/** `window.__PRELOADED_STATE__` payload; JD swaps JS `:undefined` for null before parsing. */
export function extractVscoPreloadedState(html: string): JsonObject | null {
    const m = STATE_RE.exec(html);
    if (!m) return null;
    try {
        const parsed = JSON.parse(m[1].replace(/:undefined(?=[,}])/g, ':null')) as unknown;
        return parsed && typeof parsed === 'object' ? (parsed as JsonObject) : null;
    } catch {
        return null;
    }
}

export function normalizeVscoMediaUrl(raw: string | undefined | null): string | null {
    if (!raw) return null;
    const url = raw.startsWith('//') ? `https:${raw}` : /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
        return new URL(url).toString();
    } catch {
        return null;
    }
}

function toVscoItem(media: VscoMedia | undefined, username: string, referer: string): CrawlItem | null {
    if (!media) return null;
    const id = String(media.id ?? media._id ?? '');
    const url = normalizeVscoMediaUrl(media.playbackUrl ?? media.playback_url ?? media.videoUrl ?? media.video_url);
    if (!url) return null;
    return { url, name: `${username}_${id}.mp4`, referer };
}

/** Single media page: medias.byId.<id>.media (VscoCoCrawler.java:132-136, 280-349). */
export function parseVscoSingleMedia(
    state: JsonObject,
    mediaId: string,
    username: string,
    referer: string,
): CrawlItem[] {
    const media = walk(state, ['medias', 'byId', mediaId, 'media']) as VscoMedia | undefined;
    const item = toVscoItem(media, username, referer);
    return item ? [item] : [];
}

export interface VscoProfileState {
    siteId?: string;
    authToken?: string;
    nextCursor: string | null;
    items: CrawlItem[];
}

/** First profile page: sites.siteByUsername + entities + medias.bySiteId (VscoCoCrawler.java:138-172). */
export function parseVscoProfileState(state: JsonObject, username: string, referer: string): VscoProfileState {
    const site = walk(state, ['sites', 'siteByUsername', username, 'site']);
    const siteIdRaw = walk(site, ['id']);
    const siteId = siteIdRaw === undefined || siteIdRaw === null ? undefined : String(siteIdRaw);
    const pageInfo = siteId ? (walk(state, ['medias', 'bySiteId', siteId]) as JsonObject | undefined) : undefined;
    const images = walk(state, ['entities', 'images']) as JsonObject | undefined;
    const videos = walk(state, ['entities', 'videos']) as JsonObject | undefined;
    const list = (pageInfo?.medias as unknown[] | undefined) ?? [];

    const items: CrawlItem[] = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const weak = entry as JsonObject;
        const type = String(weak.type ?? '');
        const ref = type === 'image' ? weak.image : weak.video;
        if (ref === undefined || ref === null) continue;
        const media = (type === 'image' ? images : videos)?.[String(ref)] as VscoMedia | undefined;
        const item = toVscoItem(media, username, referer);
        if (item) items.push(item);
    }

    const authToken = walk(state, ['users', 'currentUser', 'tkn']);
    const nextCursor = pageInfo?.nextCursor;
    return {
        siteId,
        authToken: typeof authToken === 'string' && authToken.length > 0 ? authToken : undefined,
        nextCursor: typeof nextCursor === 'string' && nextCursor.length > 0 ? nextCursor : null,
        items,
    };
}

/** One /api/3.0/medias/profile page (VscoCoCrawler.java:181-274). */
export function parseVscoApiPage(
    payload: JsonObject,
    username: string,
    referer: string,
): { items: CrawlItem[]; nextCursor: string | null } {
    const entries = (payload.media as unknown[] | undefined) ?? [];
    const items: CrawlItem[] = [];
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const obj = entry as JsonObject;
        if (String(obj.type ?? '') !== 'video') continue;
        const item = toVscoItem(obj.video as VscoMedia | undefined, username, referer);
        if (item) items.push(item);
    }
    const next = payload.next_cursor;
    return { items, nextCursor: typeof next === 'string' && next.length > 0 ? next : null };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const url = ctx.url.replace(/^http:\/\//i, 'https://');
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };

    const resp = await fetchWithTimeout(url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'VscoCoCrawler: profile/media not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `VscoCoCrawler: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || url;
    const html = await resp.text();
    const state = extractVscoPreloadedState(html);
    if (!state) {
        return { success: false, error: 'VscoCoCrawler: __PRELOADED_STATE__ not found' };
    }

    const parsedUrl = new URL(pageUrl);
    const pathMatch = SINGLE_MEDIA_RE.exec(parsedUrl.pathname);
    const subdomain = parsedUrl.hostname.replace(/^www\./, '').split('.')[0];
    const username = pathMatch?.[1] ?? (subdomain === 'vsco' ? '' : subdomain);
    if (!username) {
        return { success: false, error: 'VscoCoCrawler: could not determine username' };
    }

    const singleMediaId = pathMatch?.[2];
    if (singleMediaId) {
        const items = parseVscoSingleMedia(state, singleMediaId, username, pageUrl);
        if (items.length === 0) {
            return { success: false, error: 'VscoCoCrawler: media item has no playable video' };
        }
        return { success: true, title: username, items };
    }

    const profile = parseVscoProfileState(state, username, pageUrl);
    const siteId = profile.siteId;
    if (!siteId) {
        return { success: false, error: 'VscoCoCrawler: profile not found in page state' };
    }

    const items = [...profile.items];
    const seen = new Set(items.map((item) => item.url));
    let cursor = profile.nextCursor;
    for (let page = 0; cursor && page < MAX_PAGES; page++) {
        const query = new URLSearchParams({ site_id: siteId, limit: String(PAGE_SIZE), cursor });
        const apiHeaders: Record<string, string> = {
            ...headers,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
        };
        if (profile.authToken) apiHeaders.Authorization = `Bearer ${profile.authToken}`;
        const apiResp = await fetchWithTimeout(`https://vsco.co/api/3.0/medias/profile?${query.toString()}`, {
            jar: ctx.jar,
            headers: apiHeaders,
            timeoutMs: 15000,
        });
        if (!apiResp.ok) break;
        const parsed = parseVscoApiPage((await apiResp.json()) as JsonObject, username, pageUrl);
        let fresh = 0;
        for (const item of parsed.items) {
            if (seen.has(item.url)) continue;
            seen.add(item.url);
            items.push(item);
            fresh++;
        }
        if (fresh === 0) break;
        cursor = parsed.nextCursor;
    }

    if (items.length === 0) {
        return { success: false, error: 'VscoCoCrawler: profile contains no videos' };
    }
    return { success: true, title: username, items };
}
