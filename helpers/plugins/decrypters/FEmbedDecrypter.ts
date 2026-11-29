/**
 * FEmbedDecrypter (57 domains: fembed, fcdn, feurl, vcdn, diasfem, etc.).
 * Port of JDownloader's decrypter/FEmbedDecrypter.java:
 * POSTs `<origin>/api/source/<fileId>` -> extracts multi-quality MP4 sources.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseFEmbedApiResponse(json: {
    success?: boolean;
    data?: Array<{ file?: string; label?: string; type?: string }>;
}): CrawlItem[] {
    if (!json.success || !Array.isArray(json.data)) return [];
    const sorted = [...json.data]
        .filter((d) => d.file && /^https?:\/\//i.test(d.file))
        .sort(
            (a, b) =>
                (Number.parseInt((b.label ?? '0').replace(/\D/g, ''), 10) || 0) -
                (Number.parseInt((a.label ?? '0').replace(/\D/g, ''), 10) || 0),
        );
    return sorted.map((d) => ({
        url: d.file as string,
        name: d.label ? `FEmbed ${d.label}` : 'FEmbed Video',
    }));
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const idM = /\/(?:v|f)\/([A-Za-z0-9_-]+)/.exec(ctx.url);
    if (!idM) {
        return { success: false, error: 'FEmbedDecrypter: unable to extract video ID' };
    }

    const origin = new URL(ctx.url).origin;
    const resp = await fetchWithTimeout(`${origin}/api/source/${idM[1]}`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'X-Requested-With': 'XMLHttpRequest',
            Referer: ctx.url,
        },
        body: '',
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `FEmbedDecrypter: API HTTP ${resp.status}` };
    }

    const json = (await resp.json()) as {
        success?: boolean;
        data?: Array<{ file?: string; label?: string; type?: string }>;
    };
    const items = parseFEmbedApiResponse(json);
    if (items.length === 0) {
        return { success: false, error: 'FEmbedDecrypter: no playable sources returned' };
    }
    // Highest quality first (if multiple qualities returned, emit highest single item or playlist)
    return { success: true, title: `FEmbed ${idM[1]}`, items: [items[0]] };
}
