import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const QUALITIES = ['1080p', '720p', '480p', '360p', '320p', '240p'];

type JsonObject = { src?: unknown; clip?: unknown; downloadUrl?: unknown; sources?: unknown; quality?: unknown };

export function sexuDirectUrl(html: string): string | undefined {
    const settings = /var\s*playerSettings\s*=\s*(\{.*?\})\s*;\s*<\/script/is.exec(html)?.[1];
    if (!settings) return undefined;
    let clip: JsonObject = {};
    try {
        clip =
            schema.read(
                schema.parse(settings),
                schema.object({
                    clip: schema.optional(
                        schema.object({
                            downloadUrl: schema.optional(schema.unknown),
                            sources: schema.optional(schema.unknown),
                        }),
                    ),
                }),
            ).clip ?? {};
    } catch {}
    if (typeof clip.downloadUrl === 'string' && clip.downloadUrl) return clip.downloadUrl;
    const meta = /<meta property="og:video:url" content="([^<>"]+)" \/>/.exec(html)?.[1];
    if (meta) return unescapeHtml(meta);
    const sources = Array.isArray(clip.sources)
        ? schema.read(
              clip.sources,
              schema.array(
                  schema.object({
                      src: schema.optional(schema.unknown),
                      clip: schema.optional(schema.unknown),
                      downloadUrl: schema.optional(schema.unknown),
                      sources: schema.optional(schema.unknown),
                      quality: schema.optional(schema.unknown),
                  }),
              ),
          )
        : [];
    for (const quality of QUALITIES) {
        const hit = sources.find((s) => typeof s.quality === 'string' && s.quality.includes(quality));
        if (typeof hit?.src === 'string') return hit.src;
    }
    return undefined;
}

async function sexuApiUrl(ctx: PluginContext, pageUrl: string, fid: string): Promise<string | undefined> {
    const resp = await fetchWithTimeout(new URL('/api/video-info', pageUrl).toString(), {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: pageUrl,
        },
        body: `videoId=${fid}`,
        timeoutMs: 15000,
    });
    try {
        const url = schema.read(
            schema.parse(await resp.text()),
            schema.object({
                src: schema.optional(schema.unknown),
                clip: schema.optional(schema.unknown),
                downloadUrl: schema.optional(schema.unknown),
                sources: schema.optional(schema.unknown),
                quality: schema.optional(schema.unknown),
            }),
        ).downloadUrl;
        return typeof url === 'string' ? url : undefined;
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /\/(\d+)\//.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'SexuCom: unrecognised URL' };
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (resp.status === 404 || /class\s*=\s*"container page404"|>\s*This video was deleted\s*</i.test(html)) {
        return { success: false, error: 'SexuCom: video not found' };
    }
    if (!/\/\d+\//.test(new URL(pageUrl).pathname)) {
        return { success: false, error: 'SexuCom: video not found (redirected to main page)' };
    }
    let direct = sexuDirectUrl(html);
    if (!direct) direct = await sexuApiUrl(ctx, pageUrl, fid);
    if (!direct) return { success: false, error: 'SexuCom: no video source found' };
    const title = unescapeHtml(/<title>\s*([^<>"]*?)\s*<\/title>/.exec(html)?.[1] ?? fid).trim();
    return {
        success: true,
        url: new URL(direct, pageUrl).toString(),
        name: title.endsWith('.mp4') ? title : `${title}.mp4`,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
