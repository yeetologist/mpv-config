import { compact } from '../../lib/compact.ts';
import { type CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

interface TwitterTrack {
    isEventGeoblocked?: unknown;
    playbackUrl?: unknown;
    vmapUrl?: unknown;
}

const TWITTER_BEARER =
    'AAAAAAAAAAAAAAAAAAAAAIK1zgAAAAAA2tUWuhGZ2JceoId5GwYWU5GspY4%3DUq7gzFoCZs1QfwGoVdvSac3IniczZEYXIcDyumCauIXpcAPorE';

const API_HEADERS: Record<string, string> = {
    'x-twitter-active-user': 'yes',
    'x-twitter-client-language': 'en',
};

export function extractTweetId(url: string): string | null {
    const embed = /\/i\/videos\/tweet\/(\d+)/.exec(url)?.[1];
    if (embed) return embed;
    const specific = /\/status\/(\d+)\/video\/\d+/.exec(url)?.[1];
    if (specific) return specific;
    return /\/status\/(\d+)/.exec(url)?.[1] ?? null;
}

export function parseTwitterTrack(
    json: string,
): { playbackUrl: string | null; vmapUrl: string | null; geoblocked: boolean } | null {
    let track: TwitterTrack | undefined;
    try {
        track = schema.read(
            schema.parse(json),
            schema.object({
                track: schema.optional(
                    schema.object({
                        isEventGeoblocked: schema.optional(schema.unknown),
                        playbackUrl: schema.optional(schema.unknown),
                        vmapUrl: schema.optional(schema.unknown),
                    }),
                ),
            }),
        ).track;
    } catch {
        return null;
    }
    if (!track) return null;
    return {
        playbackUrl: typeof track.playbackUrl === 'string' && track.playbackUrl ? track.playbackUrl : null,
        vmapUrl: typeof track.vmapUrl === 'string' && track.vmapUrl ? track.vmapUrl : null,
        geoblocked: track.isEventGeoblocked === true,
    };
}

export function parseTwitterVmap(xml: string): string | null {
    const mp4 = /<MediaFile>\s*<!\[CDATA\[\s*(http[^<>"]*?\.mp4)/.exec(xml)?.[1];
    if (mp4) return mp4;
    return (
        /<MediaFile type="application\/x-mpegURL">\s*?<!\[CDATA\[(http[^<>"]*?)\]\]>\s*?<\/MediaFile>/.exec(xml)?.[1] ??
        null
    );
}

async function getGuestToken(jar: CookieJar, signal?: AbortSignal): Promise<string | null> {
    try {
        const resp = await fetchWithTimeout(
            'https://api.x.com/1.1/guest/activate.json',
            compact({
                jar,
                method: 'POST',
                headers: {
                    'User-Agent': DEFAULT_USER_AGENT,
                    Authorization: `Bearer ${TWITTER_BEARER}`,
                    ...API_HEADERS,
                },
                timeoutMs: 10000,
                signal,
            }),
        );
        if (!resp.ok) return null;
        const parsed = schema.read(
            await schema.response(resp),
            schema.object({ guest_token: schema.optional(schema.unknown) }),
        );
        return typeof parsed.guest_token === 'string' ? parsed.guest_token : null;
    } catch {
        return null;
    }
}

async function fetchVmap(vmapUrl: string, ctx: PluginContext): Promise<string | null> {
    const resp = await fetchWithTimeout(
        vmapUrl,
        compact({
            jar: ctx.jar,
            headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: 'https://x.com/' },
            timeoutMs: 15000,
            signal: ctx.signal,
        }),
    );
    if (!resp.ok) return null;
    return parseTwitterVmap(await resp.text());
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (/\.vmap(?:[?#]|$)/i.test(ctx.url)) {
        const vmap = await fetchVmap(ctx.url, ctx);
        if (!vmap) return { success: false, error: 'TwitterCom: no playable MediaFile in vmap' };
        return { success: true, url: vmap, referer: ctx.url, headers: { Referer: ctx.url } };
    }

    const tweetId = extractTweetId(ctx.url);
    if (!tweetId) {
        return { success: false, error: 'TwitterCom: tweet id not found in URL' };
    }

    const referer = `https://x.com/i/videos/tweet/${tweetId}`;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Authorization: `Bearer ${TWITTER_BEARER}`,
        Accept: '*/*',
        Origin: 'https://x.com',
        Referer: referer,
        ...API_HEADERS,
    };
    const guestToken = await getGuestToken(ctx.jar, ctx.signal);
    if (guestToken) headers['x-guest-token'] = guestToken;

    try {
        const resp = await fetchWithTimeout(
            `https://api.x.com/1.1/videos/tweet/config/${tweetId}.json`,
            compact({
                jar: ctx.jar,
                headers,
                timeoutMs: 15000,
                signal: ctx.signal,
            }),
        );
        if (resp.status === 400 || resp.status === 403 || resp.status === 404) {
            return { success: false, error: `TwitterCom: video not found (HTTP ${resp.status})` };
        }
        if (resp.status === 429) {
            return { success: false, error: 'TwitterCom: rate limit reached' };
        }
        if (resp.ok) {
            const track = parseTwitterTrack(await resp.text());
            if (track?.playbackUrl) {
                return { success: true, url: track.playbackUrl, referer, headers: { Referer: referer } };
            }
            if (track?.vmapUrl) {
                const vmap = await fetchVmap(track.vmapUrl, ctx);
                if (vmap) return { success: true, url: vmap, referer, headers: { Referer: referer } };
            }
        }
    } catch {}

    try {
        const pageResp = await fetchWithTimeout(
            `https://x.com/i/videos/tweet/${tweetId}`,
            compact({
                jar: ctx.jar,
                headers: { 'User-Agent': DEFAULT_USER_AGENT },
                timeoutMs: 15000,
                signal: ctx.signal,
            }),
        );
        if (pageResp.ok) {
            const html = await pageResp.text();
            const vmapUrl = /name="twitter:amplify:vmap" content="(https?:\/\/[^<>"]*?\.vmap)"/.exec(html)?.[1];
            if (vmapUrl) {
                const vmap = await fetchVmap(vmapUrl, ctx);
                if (vmap) return { success: true, url: vmap, referer, headers: { Referer: referer } };
            }
        }
    } catch {}

    return { success: false, error: 'TwitterCom: no playbackUrl/vmap found for tweet' };
}
