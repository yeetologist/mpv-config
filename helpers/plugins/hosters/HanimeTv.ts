/**
 * HanimeTv resolver (hanime.tv).
 * Port of JDownloader's HanimeTv plugin:
 * Extracts highest non-premium HLS stream from `/api/v8/video?id=<slug>` or SSR `__NUXT__` JSON.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const slugM = /\/videos\/hentai\/([^/?#]+)/i.exec(ctx.url);
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: 'https://hanime.tv/',
    };

    if (slugM) {
        try {
            const apiResp = await fetchWithTimeout(
                `https://hanime.tv/api/v8/video?id=${encodeURIComponent(slugM[1])}`,
                {
                    jar: ctx.jar,
                    headers: { ...headers, Accept: 'application/json' },
                    timeoutMs: 12000,
                },
            );
            if (apiResp.ok) {
                const json = (await apiResp.json()) as {
                    hentai_video?: { name?: string };
                    videos_manifest?: {
                        servers?: Array<{
                            streams?: Array<{ url?: string; height?: string; is_guest_allowed?: boolean }>;
                        }>;
                    };
                };
                const streams: Array<{ url: string; height: number }> = [];
                for (const srv of json.videos_manifest?.servers ?? []) {
                    for (const st of srv.streams ?? []) {
                        if (st.url && /^https?:\/\//i.test(st.url)) {
                            streams.push({ url: st.url, height: Number.parseInt(st.height ?? '0', 10) || 0 });
                        }
                    }
                }
                if (streams.length > 0) {
                    streams.sort((a, b) => b.height - a.height);
                    return {
                        success: true,
                        url: streams[0].url,
                        name: json.hentai_video?.name || slugM[1],
                        referer: 'https://hanime.tv/',
                        headers: { Referer: 'https://hanime.tv/' },
                    };
                }
            }
        } catch {
            // Fall through to HTML
        }
    }

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `HanimeTv: HTTP ${resp.status}` };
    }
    const html = await resp.text();
    const cands = extractMediaCandidates(html, resp.url || ctx.url);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: extractPageTitle(html), referer: 'https://hanime.tv/' };
    }
    return { success: false, error: 'HanimeTv: no playable streams found' };
}
