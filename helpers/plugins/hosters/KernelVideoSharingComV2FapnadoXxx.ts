import { resolve as kvsResolve, parseKvsHtml } from '../../engines/kvs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { playResult } from '../kvs_shared.ts';

const MAGIC_FAPNADO_XXX = '59230349905716806800799377149365';
const MAGIC_FAPNADO_COM = '57498501723701598260159359313752';

export function unfashFapnadoUrl(url: string, magic: string): string {
    const encoded = /\/[0-9]+\/([^/]+)\//.exec(url)?.[1];
    if (!encoded) return url;
    const chars = encoded.split('');
    for (let c = chars.length - 1; c >= 0; c--) {
        let b = c;
        for (let d = c; d < 32; d++) b += Number.parseInt(magic[d] ?? '0', 36);
        while (b >= chars.length) b -= chars.length;
        const left = chars[c],
            right = chars[b];
        if (left === undefined || right === undefined) return url;
        [chars[c], chars[b]] = [right, left];
    }
    return url.split(encoded).join(chars.join(''));
}

export function unfurlFapnadoHtml(html: string, host: string): string {
    const magic = /var a = '(\d+)'/.exec(html)?.[1] ?? (host === 'fapnado.xxx' ? MAGIC_FAPNADO_XXX : MAGIC_FAPNADO_COM);
    let out = html;
    for (const m of html.matchAll(/unfurl\("([^"]+)/g)) {
        const raw = m[1] ?? '';
        out = out.split(raw).join(unfashFapnadoUrl(raw, magic));
    }
    return out;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        timeoutMs: 15000,
    });
    const pageUrl = resp.url || ctx.url;
    const html = resp.ok ? await resp.text() : '';
    const id = /\/videos?\/(\d+)/i.exec(new URL(pageUrl).pathname)?.[1];
    if (id && html && !html.includes(`/embed/${id}`)) {
        return { success: false, error: `${ctx.entry.id}: video offline` };
    }
    const found = html ? parseKvsHtml(unfurlFapnadoHtml(html, new URL(pageUrl).hostname), pageUrl) : null;
    return found ? playResult(ctx, found.url, pageUrl, found.title) : kvsResolve(ctx);
}
