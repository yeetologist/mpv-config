import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { parseKemonoPostUrl } from '../hosters/KemonoParty.ts';

const MEDIA_EXT_RE = /\.(?:mp4|m4v|mkv|webm|mov|avi|flv|wmv|mp3|flac|m4a|wav|ogg|opus)(?:[?#]|$)/i;

interface KemonoPost {
    id?: string;
    title?: string;
    file?: { name?: string; path?: string };
    attachments?: Array<{ name?: string; path?: string }>;
}

export function extractKemonoMediaItems(posts: KemonoPost[], origin: string, referer: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    const addFile = (path?: string, name?: string) => {
        if (!path) return;
        if (!MEDIA_EXT_RE.test(path) && !MEDIA_EXT_RE.test(name || '')) return;
        const url = path.startsWith('http') ? path : `${origin}/data${path}`;
        if (seen.has(url)) return;
        seen.add(url);
        items.push({ url, name: name || path.split('/').pop() || 'Kemono Media', referer });
    };

    for (const p of posts) {
        addFile(p.file?.path, p.file?.name || p.title);
        for (const att of p.attachments ?? []) {
            addFile(att.path, att.name || p.title);
        }
    }
    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Referer: ctx.url,
    };

    const postInfo = parseKemonoPostUrl(ctx.url);
    if (postInfo) {
        const resp = await fetchWithTimeout(
            `${postInfo.origin}/api/v1/${postInfo.service}/user/${postInfo.userId}/post/${postInfo.postId}`,
            { jar: ctx.jar, headers, timeoutMs: 15000 },
        );
        if (!resp.ok) {
            return { success: false, error: `KemonoPartyCrawler: API HTTP ${resp.status}` };
        }
        const json = schema.read(
            await schema.response(resp),
            schema.object({
                post: schema.optional(
                    schema.object({
                        id: schema.optional(schema.text),
                        title: schema.optional(schema.text),
                        file: schema.optional(
                            schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) }),
                        ),
                        attachments: schema.optional(
                            schema.array(
                                schema.object({
                                    name: schema.optional(schema.text),
                                    path: schema.optional(schema.text),
                                }),
                            ),
                        ),
                    }),
                ),
                id: schema.optional(schema.text),
                title: schema.optional(schema.text),
                file: schema.optional(
                    schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) }),
                ),
                attachments: schema.optional(
                    schema.array(
                        schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) }),
                    ),
                ),
            }),
        );
        const post = json.post ?? json;
        const items = extractKemonoMediaItems([post], postInfo.origin, ctx.url);
        if (items.length === 0) {
            return { success: false, error: 'KemonoPartyCrawler: no video/audio attachments in post' };
        }
        return { success: true, title: post.title || `Kemono Post ${postInfo.postId}`, items };
    }

    const u = new URL(ctx.url);
    const userM = /^\/([^/]+)\/user\/([^/?#]+)/i.exec(u.pathname);
    if (!userM) {
        return { success: false, error: 'KemonoPartyCrawler: unsupported URL format' };
    }

    const resp = await fetchWithTimeout(`${u.origin}/api/v1/${userM[1]}/user/${userM[2]}`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `KemonoPartyCrawler: profile API HTTP ${resp.status}` };
    }
    const posts = schema.read(
        await schema.response(resp),
        schema.array(
            schema.object({
                id: schema.optional(schema.text),
                title: schema.optional(schema.text),
                file: schema.optional(
                    schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) }),
                ),
                attachments: schema.optional(
                    schema.array(
                        schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) }),
                    ),
                ),
            }),
        ),
    );
    const items = extractKemonoMediaItems(Array.isArray(posts) ? posts : [], u.origin, ctx.url);
    if (items.length === 0) {
        return { success: false, error: 'KemonoPartyCrawler: no playable media found for creator' };
    }
    return { success: true, title: `${userM[1]}/${userM[2]}`, items };
}
