import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const VIDEO_EXT_RE = /\.(?:mp4|m4v|mkv|webm|mov|avi|flv|wmv|mp3|flac|m4a|wav|ogg|opus)(?:[?#]|$)/i;

export function parseKemonoPostUrl(
    rawUrl: string,
): { origin: string; service: string; userId: string; postId: string } | null {
    try {
        const u = new URL(rawUrl);
        const m = /^\/([^/]+)\/user\/([^/]+)\/post\/([a-z0-9]+)/i.exec(u.pathname);
        if (!m) return null;
        return { origin: u.origin, service: required(m[1]), userId: required(m[2]), postId: required(m[3]) };
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (/\/data\/[a-f0-9]{2}\/[a-f0-9]{2}\//i.test(ctx.url)) {
        return {
            success: true,
            url: ctx.url,
            name: decodeURIComponent(ctx.url.split('/').pop()?.split('?')[0] || 'Kemono Media'),
            referer: `${new URL(ctx.url).origin}/`,
        };
    }

    const parsed = parseKemonoPostUrl(ctx.url);
    if (!parsed) {
        return { success: false, error: 'KemonoParty: unsupported URL format' };
    }

    const apiUrl = `${parsed.origin}/api/v1/${parsed.service}/user/${parsed.userId}/post/${parsed.postId}`;
    const resp = await fetchWithTimeout(apiUrl, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'application/json',
            Referer: ctx.url,
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'KemonoParty: post not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `KemonoParty: API HTTP ${resp.status}` };
    }

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            post: schema.optional(
                schema.object({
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
            title: schema.optional(schema.text),
            file: schema.optional(
                schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) }),
            ),
            attachments: schema.optional(
                schema.array(schema.object({ name: schema.optional(schema.text), path: schema.optional(schema.text) })),
            ),
        }),
    );
    const post = json.post ?? json;
    const candidates: Array<{ name?: string; path: string }> = [];
    if (post.file?.path) candidates.push(compact({ name: post.file.name, path: post.file.path }));
    for (const att of post.attachments ?? []) {
        if (att.path) candidates.push(compact({ name: att.name, path: att.path }));
    }

    const media = candidates.find((c) => VIDEO_EXT_RE.test(c.path) || VIDEO_EXT_RE.test(c.name || '')) ?? candidates[0];
    if (!media) {
        return { success: false, error: 'KemonoParty: no media attachments in post' };
    }

    const mediaUrl = media.path.startsWith('http') ? media.path : `${parsed.origin}/data${media.path}`;
    return {
        success: true,
        url: mediaUrl,
        name: media.name || post.title || parsed.postId,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
