import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

interface FEmbedVideo {
    file?: string;
    label?: string;
    type?: string;
}

function labelRank(label: string | undefined): number {
    return Number.parseInt((label ?? '0').replace(/\D/g, ''), 10) || 0;
}

export function parseFEmbedSourceTags(html: string, pageUrl: string): CrawlItem[] {
    const items: CrawlItem[] = [];
    for (const tagM of html.matchAll(/<source\s*([^>]+)>/gi)) {
        const src = /src\s*=\s*["']?([^"'\s>]+)/i.exec(required(tagM[1]))?.[1];
        const type = /type\s*=\s*["']?video\/([^"'\s>]+)/i.exec(required(tagM[1]))?.[1];
        if (!src || !type) continue;
        const label = /title\s*=\s*["'](\d+p)/i.exec(required(tagM[1]))?.[1];
        try {
            const url = new URL(src, pageUrl).toString();
            items.push({ url, name: `FEmbed ${label ?? '1080p'}` });
        } catch {}
    }
    return items;
}

export function parseFEmbedApiResponse(json: { success?: boolean; data?: Array<FEmbedVideo> | string }): CrawlItem[] {
    if (!json.success || !json.data) return [];
    let videos: FEmbedVideo[] = [];
    if (typeof json.data === 'string') {
        try {
            const parsed = schema.read(
                schema.parse(json.data),
                schema.array(
                    schema.object({
                        file: schema.optional(schema.text),
                        label: schema.optional(schema.text),
                        type: schema.optional(schema.text),
                    }),
                ),
            );
            if (Array.isArray(parsed)) videos = parsed;
        } catch {
            return [];
        }
    } else if (Array.isArray(json.data)) {
        videos = json.data;
    }
    const sorted = [...videos]
        .filter((d) => d.file && /^https?:\/\//i.test(d.file))
        .sort((a, b) => labelRank(b.label) - labelRank(a.label));
    return sorted.map((d) => ({
        url: required(d.file),
        name: d.label ? `FEmbed ${d.label}` : 'FEmbed Video',
    }));
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const idM = /\/(?:v|f)\/([A-Za-z0-9_-]+)/.exec(ctx.url);
    if (!idM) {
        return { success: false, error: 'FEmbedDecrypter: unable to extract video ID' };
    }

    const headers = {
        'User-Agent': DEFAULT_USER_AGENT,
        'X-Requested-With': 'XMLHttpRequest',
        Referer: ctx.url,
    };

    const pageResp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (pageResp.ok) {
        const html = await pageResp.text();
        const sources = parseFEmbedSourceTags(html, pageResp.url || ctx.url);
        if (sources.length > 0) {
            return { success: true, title: `FEmbed ${idM[1]}`, items: [required(sources[0])] };
        }
    }

    const host = new URL(ctx.url).hostname;
    if (host === 'fileone.tv') {
        return { success: false, error: 'FEmbedDecrypter: no sources found (fileone.tv has no API)' };
    }

    const resp = await fetchWithTimeout(`${new URL(ctx.url).origin}/api/source/${idM[1]}`, {
        method: 'POST',
        jar: ctx.jar,
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: '',
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `FEmbedDecrypter: API HTTP ${resp.status}` };
    }

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            success: schema.optional(schema.boolean),
            data: schema.optional(
                schema.union([
                    schema.text,
                    schema.array(
                        schema.object({
                            file: schema.optional(schema.text),
                            label: schema.optional(schema.text),
                            type: schema.optional(schema.text),
                        }),
                    ),
                ]),
            ),
        }),
    );
    const items = parseFEmbedApiResponse(json);
    if (items.length === 0) {
        return { success: false, error: 'FEmbedDecrypter: no playable sources returned' };
    }
    return { success: true, title: `FEmbed ${idM[1]}`, items: [required(items[0])] };
}
