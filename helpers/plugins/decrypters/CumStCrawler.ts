import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export const CUMST_MEDIA_ORIGIN = 'https://cdn.cum.st';

const idSchema = schema.optional(schema.union([schema.text, schema.number]));
const entries = schema.array(schema.object({ id: idSchema }));
const attachmentSchema = schema.object({
    locked: schema.optional(schema.boolean),
    storageKey: schema.optional(schema.text),
    originalFilename: schema.optional(schema.text),
    variants: schema.optional(schema.array(schema.object({ name: schema.optional(schema.text) }))),
});
const contentSchema = schema.object({
    id: idSchema,
    caption: schema.optional(schema.nullable(schema.text)),
    attachments: schema.optional(schema.array(attachmentSchema)),
    posts: schema.optional(entries),
    dms: schema.optional(entries),
});
type CumStAttachment = schema.Input<typeof attachmentSchema>;
export type CumStContentPayload = schema.Input<typeof contentSchema>;
export function pickCumStVariant(attachment: CumStAttachment): string | null {
    let fallback: string | null = null;
    for (const variant of attachment.variants ?? []) {
        if (!variant.name) continue;
        if (fallback === null) fallback = variant.name;
        if (variant.name.toLowerCase().startsWith('original')) return variant.name;
    }
    return fallback;
}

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

    const getJson = async <S extends schema.Schema>(
        expected: S,
        target: string,
    ): Promise<{ ok: boolean; status: number; data: schema.Input<S> | null }> => {
        const resp = await fetchWithTimeout(target, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) return { ok: false, status: resp.status, data: null };
        return { ok: true, status: resp.status, data: schema.read(await schema.response(resp), expected) };
    };

    const post = POST_RE.exec(url.pathname);
    if (post) {
        const [, service, creatorId, postId] = post;
        const res = await getJson(contentSchema, `${apiBase}/${service}/user/${creatorId}/post/${postId}`);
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
        const res = await getJson(
            contentSchema,
            `${apiBase}/${service}/user/${creatorId}/dm/${encodeURIComponent(required(dmId))}`,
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
    let offset = 0;
    for (;;) {
        const list = await getJson(contentSchema, `${apiBase}/${service}/user/${creatorId}/posts?n=50&o=${offset}`);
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
            const res = await getJson(contentSchema, `${apiBase}/${service}/user/${creatorId}/post/${entry.id}`);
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
