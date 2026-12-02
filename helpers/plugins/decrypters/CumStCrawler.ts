/**
 * CumStCrawler decrypter (cum.st - onlyfans/fansly mirror).
 * Port of JDownloader's decrypter/CumStCrawler.java:
 *   post/dm: /api/v1/<service>/user/<creatorId>/<post|dm>/<id>
 *   profile: /api/v1/<service>/user/<creatorId>/posts?n=50&o=<offset>
 * Media URL is content-addressed: https://cdn.cum.st/media/<storageKey>/<originalVariant>
 */
// JD-SYNC: decrypter/CumStCrawler.java:356-397 (content API), 491-538 (media url), 541-560 (variant pick)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export const CUMST_MEDIA_ORIGIN = 'https://cdn.cum.st';

interface CumStVariant {
    name?: string;
}

interface CumStAttachment {
    locked?: boolean;
    storageKey?: string;
    originalFilename?: string;
    variants?: CumStVariant[];
}

export interface CumStContentPayload {
    id?: string | number;
    caption?: string | null;
    attachments?: CumStAttachment[];
    posts?: Array<{ id?: string | number }>;
    dms?: Array<{ id?: string | number }>;
}

/** JD uses the variant named "original*", else the first one (CumStCrawler.java:541-560). */
export function pickCumStVariant(attachment: CumStAttachment): string | null {
    let fallback: string | null = null;
    for (const variant of attachment.variants ?? []) {
        if (!variant.name) continue;
        if (fallback === null) fallback = variant.name;
        if (variant.name.toLowerCase().startsWith('original')) return variant.name;
    }
    return fallback;
}

/** Unlocked attachments -> cdn.cum.st media URLs (CumStCrawler.java:382-397 + 491-538). */
export function parseCumStContent(payload: CumStContentPayload, referer: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    for (const attachment of payload.attachments ?? []) {
        if (attachment.locked) continue;
        const storageKey = attachment.storageKey;
        if (!storageKey) continue;
        const variant = pickCumStVariant(attachment);
        if (!variant) continue;
        const url = `${CUMST_MEDIA_ORIGIN}/media/${storageKey}/${variant}`;
        if (seen.has(url)) continue;
        seen.add(url);
        // JD: originalFilename, else storageKey + variant extension (CumStCrawler.java:511-516).
        const dot = variant.lastIndexOf('.');
        const ext = dot >= 0 ? variant.slice(dot + 1) : null;
        items.push({
            url,
            name: attachment.originalFilename || (ext ? `${storageKey}.${ext}` : storageKey),
            referer,
        });
    }
    return items;
}

const POST_RE = /^\/creators\/([^/]+)\/([A-Za-z0-9\-:_]+)\/post\/(\d+)/i;
const DM_RE = /^\/creators\/([^/]+)\/([A-Za-z0-9\-:_]+)\/dm\/([\w-]+)/i;
const PROFILE_RE = /^\/creators\/([^/]+)\/([A-Za-z0-9\-:_]+)/i;

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const url = new URL(ctx.url);
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Referer: ctx.url,
    };
    const apiBase = `${url.origin}/api/v1`;

    const getJson = async <T>(target: string): Promise<{ ok: boolean; status: number; data: T | null }> => {
        const resp = await fetchWithTimeout(target, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) return { ok: false, status: resp.status, data: null };
        return { ok: true, status: resp.status, data: (await resp.json()) as T };
    };

    const post = POST_RE.exec(url.pathname);
    if (post) {
        const [, service, creatorId, postId] = post;
        const res = await getJson<CumStContentPayload>(`${apiBase}/${service}/user/${creatorId}/post/${postId}`);
        if (!res.ok || !res.data) {
            return { success: false, error: `CumStCrawler: post API HTTP ${res.status}` };
        }
        const items = parseCumStContent(res.data, ctx.url);
        if (items.length === 0) {
            return { success: false, error: 'CumStCrawler: post has no unlocked media' };
        }
        return { success: true, title: `${creatorId} - ${postId}`, items };
    }

    const dm = DM_RE.exec(url.pathname);
    if (dm) {
        const [, service, creatorId, dmId] = dm;
        const res = await getJson<CumStContentPayload>(
            `${apiBase}/${service}/user/${creatorId}/dm/${encodeURIComponent(dmId)}`,
        );
        if (!res.ok || !res.data) {
            return { success: false, error: `CumStCrawler: dm API HTTP ${res.status}` };
        }
        const items = parseCumStContent(res.data, ctx.url);
        if (items.length === 0) {
            return { success: false, error: 'CumStCrawler: dm has no unlocked media' };
        }
        return { success: true, title: `${creatorId} - ${dmId}`, items };
    }

    const profile = PROFILE_RE.exec(url.pathname);
    if (!profile) {
        return { success: false, error: 'CumStCrawler: unsupported URL' };
    }
    const [, service, creatorId] = profile;
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    // JD pages the profile API with n=50&o=<offset> until an empty page (CumStCrawler.java:181-270).
    let offset = 0;
    for (;;) {
        const list = await getJson<CumStContentPayload>(
            `${apiBase}/${service}/user/${creatorId}/posts?n=50&o=${offset}`,
        );
        if (!list.ok || !list.data) {
            if (offset === 0) {
                return { success: false, error: `CumStCrawler: profile API HTTP ${list.status}` };
            }
            break;
        }
        const posts = list.data.posts ?? [];
        if (posts.length === 0) break;
        for (const entry of posts) {
            if (entry.id === undefined) continue;
            const res = await getJson<CumStContentPayload>(`${apiBase}/${service}/user/${creatorId}/post/${entry.id}`);
            if (!res.ok || !res.data) continue;
            for (const item of parseCumStContent(res.data, ctx.url)) {
                if (seen.has(item.url)) continue;
                seen.add(item.url);
                items.push(item);
            }
        }
        if (posts.length < 50) break;
        offset += posts.length;
    }
    if (items.length === 0) {
        return { success: false, error: 'CumStCrawler: profile has no unlocked media' };
    }
    return { success: true, title: `${service} - ${creatorId}`, items };
}
