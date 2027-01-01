import { resolve as kvsResolve } from '../engines/kvs.ts';
import { compact } from '../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext, ResolverHeaders } from '../lib/plugin_types.ts';
import * as schema from '../lib/schema.ts';

const FORMAT_HEIGHT: Record<string, number> = {
    '_sd.mp4': 480,
    '.mp4': 480,
    '_hd.mp4': 720,
    '_hq.mp4': 720,
    '_fhd.mp4': 1080,
};

export function playResult(ctx: PluginContext, url: string, referer: string, name?: string): HosterResult {
    const headers: ResolverHeaders = { Referer: referer };
    if (ctx.jar.size > 0) headers.Cookie = ctx.jar.toHeader();
    return compact({ success: true, url, name, referer, headers });
}

export function decryptPlainRendition(raw: string): string | undefined {
    const parts = raw.split('||');
    let url = parts[0] ?? '';
    if (!url.startsWith('http')) return undefined;
    if (parts.length === 2 || parts.length === 4) {
        url = url.replace(/\/get_file\/\d+\/[0-9a-z]{32}\//, () => parts[1] ?? '');
    }
    if (parts.length === 4) url = `${url}&lip=${parts[2]}&lt=${parts[3]}`;
    return /^https?:\/\//.test(url) ? url : undefined;
}

export function pickVideoFileRendition(renditions: unknown): { url: string; height: number } | undefined {
    let best: { url: string; height: number } | undefined;
    const rendition = schema.object({ format: schema.text, video_url: schema.text });
    for (const { format, video_url: raw } of schema.validItems(renditions, rendition)) {
        const url = decryptPlainRendition(raw);
        if (!url) continue;
        const height = FORMAT_HEIGHT[format.toLowerCase()] ?? 1;
        if (!best || height > best.height) best = { url, height };
    }
    return best;
}

export async function kvsVideoFileResolve(ctx: PluginContext): Promise<HosterResult> {
    const u = new URL(ctx.url);
    const fuid = /\/(?:embed|videos?)\/(\d+)/i.exec(u.pathname)?.[1];
    if (!fuid) return kvsResolve(ctx);
    const resp = await fetchWithTimeout(`${u.origin}/api/videofile.php?video_id=${fuid}&lifetime=8640000`, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            Referer: ctx.url,
            'X-Requested-With': 'XMLHttpRequest',
        },
        timeoutMs: 15000,
    });
    const best = resp.ok ? pickVideoFileRendition(await schema.response(resp).catch(() => undefined)) : undefined;
    return best ? playResult(ctx, best.url, ctx.url) : kvsResolve(ctx);
}
