/**
 * KemonoParty resolver (8 domains: coomer.st/su/party, kemono.cr/su/party, pawchive.pw/st).
 * Port of JDownloader's hoster/KemonoParty.java:
 * Calls `/api/v1/<service>/user/<userId>/post/<postId>` -> extracts direct video/media attachment URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const VIDEO_EXT_RE = /\.(?:mp4|m4v|mkv|webm|mov|avi|flv|wmv|mp3|flac|m4a|wav|ogg|opus)(?:[?#]|$)/i;

export function parseKemonoPostUrl(
    rawUrl: string,
): { origin: string; service: string; userId: string; postId: string } | null {
    try {
        const u = new URL(rawUrl);
        const m = /^\/([^/]+)\/user\/([^/]+)\/post\/([a-z0-9]+)/i.exec(u.pathname);
        if (!m) return null;
        return { origin: u.origin, service: m[1], userId: m[2], postId: m[3] };
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    // Direct /data/... CDN attachment URL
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

    const json = (await resp.json()) as {
        post?: {
            title?: string;
            file?: { name?: string; path?: string };
            attachments?: Array<{ name?: string; path?: string }>;
        };
        title?: string;
        file?: { name?: string; path?: string };
        attachments?: Array<{ name?: string; path?: string }>;
    };
    const post = json.post ?? json;
    const candidates: Array<{ name?: string; path: string }> = [];
    if (post.file?.path) candidates.push({ name: post.file.name, path: post.file.path });
    for (const att of post.attachments ?? []) {
        if (att.path) candidates.push({ name: att.name, path: att.path });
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
