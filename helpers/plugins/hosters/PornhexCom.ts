import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

function parseSourceArray(raw: string): unknown[] | undefined {
    const relaxed = raw.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
    try {
        const v: unknown = schema.parse(relaxed);
        return Array.isArray(v) ? v : undefined;
    } catch {
        return undefined;
    }
}

function qualityOf(v: unknown): number {
    if (typeof v === 'number') return Math.trunc(v);
    if (typeof v === 'string') return Number(/(\d+)p?$/.exec(v)?.[1] ?? 0);
    return 0;
}

export function pickPornhexSource(html: string): string | undefined {
    const raw = /videoSources\s*=\s*(\[[^\]]+\])/.exec(html)?.[1];
    const entries = raw ? parseSourceArray(raw) : undefined;
    if (!entries) return undefined;
    let picked: string | undefined;
    let pickedQuality = -1;
    for (const e of entries) {
        if (typeof e === 'string') {
            if (entries.length === 1 && e.startsWith('http')) return e;
            continue;
        }
        if (typeof e !== 'object' || e === null) continue;
        const obj = schema.read(
            e,
            schema.object({
                file: schema.optional(schema.unknown),
                src: schema.optional(schema.unknown),
                key: schema.optional(schema.unknown),
                label: schema.optional(schema.unknown),
                res: schema.optional(schema.unknown),
            }),
        );
        const rawUrl = 'file' in obj ? obj.file : obj.src;
        if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.includes('.mpd')) continue;
        const url = obj.key != null ? `${rawUrl}?h=${String(obj.key)}` : rawUrl;
        const quality = qualityOf(obj.label) || qualityOf(obj.res);
        if (quality > pickedQuality) {
            pickedQuality = quality;
            picked = url;
        }
    }
    return picked;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const isEmbed = /\/video\/embed\//i.test(ctx.url);
    const fid = /\/video\/(?:embed\/)?([\w-]+)/i.exec(new URL(ctx.url).pathname)?.[1];
    if (!fid) return { success: false, error: 'PornhexCom: unrecognised URL' };
    if (!isEmbed && !fid.includes('-')) return { success: false, error: 'PornhexCom: video not found' };
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'PornhexCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `PornhexCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const src = pickPornhexSource(html);
    if (!src) return { success: false, error: 'PornhexCom: no stream found' };
    const slug = isEmbed ? /clickUrl = 'https?:\/\/[^/]+\/video\/([\w-]+)/.exec(html)?.[1] : fid;
    return compact({
        success: true,
        url: new URL(src, pageUrl).toString(),
        name: slug ? slug.replace(/-/g, ' ').trim() : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
