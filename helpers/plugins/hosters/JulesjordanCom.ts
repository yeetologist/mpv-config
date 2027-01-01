import { resolveGenericMedia } from '../../engines/generic_media.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';
import { absoluteUrl, firstSpecUrl } from '../jd_sources.ts';

const TRAILER_RE = /.+\/(?:trial|members)\/.+\.html$/i;

export function julesTrialUrl(url: string): string | undefined {
    const m = /^https?:\/\/([^/]+)\/[^/]+\/(.+)$/i.exec(url);
    return m ? `https://www.${required(m[1]).replace(/^www\./i, '')}/trial/${m[2]}` : undefined;
}

export function pickJulesTrailer(html: string, pageUrl: string): string | undefined {
    let best: string | undefined;
    let bestWidth = 0;
    for (const m of html.matchAll(/movie\["[^"]+"\]\["[^"]+"\] = (\{.*?\})/g)) {
        let entry: { movie_width?: unknown; path?: unknown };
        try {
            entry = schema.read(
                schema.parse(required(m[1])),
                schema.object({ movie_width: schema.optional(schema.unknown), path: schema.optional(schema.unknown) }),
            );
        } catch {
            continue;
        }
        const width = Number(entry.movie_width ?? 0);
        const path = typeof entry.path === 'string' ? entry.path : '';
        if (width > bestWidth && path) {
            bestWidth = width;
            best = path;
        }
    }
    if (best) return absoluteUrl(best, pageUrl);
    return firstSpecUrl(html, /<source data-bitrate="trailer"[^>]*src="(http[^"]+)/, pageUrl);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const free = TRAILER_RE.test(ctx.url) ? julesTrialUrl(ctx.url) : undefined;
    if (free) {
        const resp = await fetchWithTimeout(free, { jar: ctx.jar, timeoutMs: 15000 });
        if (resp.ok) {
            const pageUrl = resp.url || free;
            const url = pickJulesTrailer(await resp.text(), pageUrl);
            if (url) return { success: true, url, referer: pageUrl, headers: { Referer: pageUrl } };
        }
    }
    const res = await resolveGenericMedia(ctx, { allowPlaywright: false });
    if (res.success) return res;
    if (ctx.jar.size === 0) {
        return {
            success: false,
            error: 'JulesjordanCom: account cookies required (add to cookies.txt)',
            auth_required: true,
        };
    }
    return res;
}
