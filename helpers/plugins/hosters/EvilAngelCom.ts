import { resolve as resolveEvilangel } from '../../engines/evilangel.ts';
import { compact } from '../../lib/compact.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const TRAILER_URL = /^https?:\/\/(?:www\.)?evilangel\.com\/[a-z]{2}\/video\/([A-Za-z0-9\-_%]+)\/(\d+)$/i;
const DEFAULT_TRAILER_SERVER = 'https://trailers-evilangel.gammacdn.com';
const TRAILER_QUALITIES = ['2160p', '1080p', '720p', '540p', '480p', '240p', '160p'];

export function findEvilangelTrailerPath(html: string): string | null {
    for (const quality of TRAILER_QUALITIES) {
        const m = new RegExp(`file="(/[^<>"]*?/trailers/[^<>"]+\\.mp4)" size="${quality}`).exec(html);
        if (m?.[1]) return m[1];
    }
    return null;
}

export function parseEvilangelPlayerOptions(html: string): { host?: string; sceneTitle?: string } {
    const raw = /ScenePlayerOptions = (\{.*?\});window\./.exec(html)?.[1];
    if (!raw) return {};
    try {
        const opts = schema.read(
            schema.parse(raw),
            schema.object({
                playerOptions: schema.optional(
                    schema.object({
                        host: schema.optional(schema.unknown),
                        sceneTitle: schema.optional(schema.unknown),
                    }),
                ),
            }),
        ).playerOptions;
        return compact({
            host: typeof opts?.host === 'string' ? opts.host : undefined,
            sceneTitle: typeof opts?.sceneTitle === 'string' ? opts.sceneTitle : undefined,
        });
    } catch {
        return {};
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    if (!TRAILER_URL.test(ctx.url)) return resolveEvilangel(ctx);
    ctx.jar.set('enterSite', 'en');
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'EvilAngelCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `EvilAngelCom: HTTP ${resp.status}` };
    const html = await resp.text();
    const path = findEvilangelTrailerPath(html);
    if (!path) {
        return { success: false, error: 'EvilAngelCom: no trailer on page (account required)', auth_required: true };
    }
    const player = parseEvilangelPlayerOptions(html);
    const fileId = TRAILER_URL.exec(ctx.url)?.[2] ?? '';
    const pageUrl = resp.url || ctx.url;
    return compact({
        success: true,
        url: (player.host || DEFAULT_TRAILER_SERVER) + path,
        name: player.sceneTitle ? `${fileId}_${player.sceneTitle}` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
