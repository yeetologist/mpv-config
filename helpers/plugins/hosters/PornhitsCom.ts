import { extractPageTitle } from '../../engines/generic_media.ts';
import { isKvsOfflineHtml } from '../../engines/kvs.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext, ResolverHeaders } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export const BASE164_ALPHABET = 'АВСDЕFGHIJKLМNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,~';
const KEEP_ONLY = /[^АВСЕМA-Za-z0-9.,~\\]/g;

function jsUnescape(s: string): string {
    return s.replace(/%u([0-9a-fA-F]{4})|%([0-9a-fA-F]{2})/g, (_m, u?: string, h?: string) =>
        String.fromCharCode(Number.parseInt(u ?? h ?? '0', 16)),
    );
}

export function decodeMagic(magic: string): string {
    const e = magic.replace(KEEP_ONLY, '');
    let n = '';
    let r = 0;
    do {
        let i = BASE164_ALPHABET.indexOf(e.charAt(r++));
        const second = BASE164_ALPHABET.indexOf(e.charAt(r++));
        const a = BASE164_ALPHABET.indexOf(e.charAt(r++));
        const s = BASE164_ALPHABET.indexOf(e.charAt(r++));
        i = (i << 2) | (second >> 4);
        const o = ((15 & second) << 4) | (a >> 2);
        const l = ((3 & a) << 6) | s;
        n += String.fromCharCode(i);
        if (a !== 64) n += String.fromCharCode(o);
        if (s !== 64) n += String.fromCharCode(l);
    } while (r < e.length);
    return jsUnescape(n);
}

export function parseMagicString(html: string): string | undefined {
    return (
        /invideo_class\}\}\}, '([^']+)/.exec(html)?.[1] ?? /'([^']+)', null\);\s*\} else \{setTimeout/.exec(html)?.[1]
    );
}

export function parsePornhitsVideoUrl(html: string): string | undefined {
    const magic = parseMagicString(html);
    if (!magic) return undefined;
    let qualities: unknown;
    try {
        qualities = schema.parse(decodeMagic(magic));
    } catch {
        return undefined;
    }
    if (!Array.isArray(qualities)) return undefined;
    for (const q of schema.read(
        qualities,
        schema.array(
            schema.nullable(
                schema.object({ format: schema.optional(schema.unknown), video_url: schema.optional(schema.unknown) }),
            ),
        ),
    )) {
        if (String(q?.format ?? '').toLowerCase() === '_hq.mp4' && typeof q?.video_url === 'string') {
            return decodeMagic(q.video_url);
        }
    }
    return undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'PornhitsCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `PornhitsCom: HTTP ${resp.status} ${resp.statusText}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const video = parsePornhitsVideoUrl(html);
    if (!video) {
        if (isKvsOfflineHtml(html)) return { success: false, error: 'PornhitsCom: video offline' };
        return { success: false, error: 'PornhitsCom: plugin defect, no _hq.mp4 quality in page' };
    }
    const outHeaders: ResolverHeaders = { Referer: pageUrl };
    if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();
    const title = /vit\s*:\s*"([^"]+)/.exec(html)?.[1] ?? extractPageTitle(html);
    return compact({
        success: true,
        url: new URL(video, pageUrl).toString(),
        name: title,
        referer: pageUrl,
        headers: outHeaders,
    });
}
