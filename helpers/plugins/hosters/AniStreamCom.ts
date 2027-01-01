import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { extractXfsFuid, resolve as resolveXfs } from '../../engines/xfs.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';
import { getPluginSpec, matchesOfflineSpec } from '../../lib/spec_loader.ts';

export interface AniStreamSource {
    url: string;
    res: number;
    isHls: boolean;
}

interface AniStreamPlaylist {
    playlist?: Array<{ sources?: Array<{ src?: string; res?: number | string }> }>;
}

export function extractAniStreamSources(html: string, baseUrl: string): AniStreamSource[] {
    const b64 = /src\s*=\s*"data:text\/javascript;base64,([^"]+)"/i.exec(html)?.[1];
    if (!b64) return [];
    let parsed: AniStreamPlaylist;
    try {
        parsed = schema.read(
            schema.parse(Buffer.from(b64, 'base64').toString('utf8')),
            schema.object({
                playlist: schema.optional(
                    schema.array(
                        schema.object({
                            sources: schema.optional(
                                schema.array(
                                    schema.object({
                                        src: schema.optional(schema.text),
                                        res: schema.optional(schema.union([schema.text, schema.number])),
                                    }),
                                ),
                            ),
                        }),
                    ),
                ),
            }),
        );
    } catch {
        return [];
    }
    const sources = parsed.playlist?.[0]?.sources;
    if (!Array.isArray(sources)) return [];
    const out: AniStreamSource[] = [];
    for (const source of sources) {
        if (!source?.src) continue;
        try {
            const url = new URL(source.src, baseUrl).toString();
            if (!/^https?:\/\//i.test(url)) continue;
            out.push({ url, res: Number(source.res) || 0, isHls: /\.m3u8(?:[?#]|$)/i.test(url) });
        } catch {}
    }
    return out;
}

export function pickAniStreamUrl(sources: AniStreamSource[]): string | null {
    let best: AniStreamSource | null = null;
    let hls: string | null = null;
    for (const source of sources) {
        if (source.isHls) {
            hls ??= source.url;
            continue;
        }
        if (!best || source.res > best.res) best = source;
    }
    return best?.url ?? hls;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const spec = getPluginSpec('hoster', ctx.entry.id);
    const fuid = extractXfsFuid(ctx.url);
    const origin = new URL(ctx.url).origin;
    const targetUrl = fuid && !/\/embed-/i.test(ctx.url) ? `${origin}/embed-${fuid}.html` : ctx.url;

    try {
        const resp = await fetchWithTimeout(targetUrl, {
            jar: ctx.jar,
            headers: { 'User-Agent': DEFAULT_USER_AGENT },
            timeoutMs: 15000,
        });
        if (resp.ok) {
            const pageUrl = resp.url || targetUrl;
            const html = await resp.text();
            if (matchesOfflineSpec(html, spec.offlineRegexes)) {
                return { success: false, error: `${ctx.entry.id}: file offline or deleted` };
            }
            const title = extractPageTitle(html);
            const candidates = extractMediaCandidates(html, pageUrl);
            if (candidates.length > 0) {
                return compact({ success: true, url: required(candidates[0]).url, name: title, referer: pageUrl });
            }
            const picked = pickAniStreamUrl(extractAniStreamSources(html, pageUrl));
            if (picked) {
                return compact({
                    success: true,
                    url: picked,
                    name: title,
                    referer: pageUrl,
                    headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
                });
            }
        }
    } catch {}

    return resolveXfs(ctx);
}
