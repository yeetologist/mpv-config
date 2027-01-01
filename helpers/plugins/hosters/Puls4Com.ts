import { compact } from '../../lib/compact.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const QUALITIES = ['h3', 'h1', 'h2', 'h4'];

export function extractPuls4UrlPart(url: string): string | null {
    return /puls4\.com\/(.+)/.exec(url)?.[1] ?? null;
}

export function extractPuls4MobileIdFromUrl(url: string): string | null {
    return /(\d{5,})$/.exec(url)?.[1] ?? null;
}

export function extractPuls4MobileIdFromPage(html: string): string | null {
    return /\/video-grid\/(\d+)/.exec(html.replace(/\\/g, ''))?.[1] ?? null;
}

export function parsePuls4Single(json: string): { url: string; title?: string } | null {
    try {
        const parsed = schema.read(
            schema.parse(json),
            schema.object({
                title: schema.optional(schema.unknown),
                files: schema.optional(schema.dictionary(schema.object({ url: schema.optional(schema.unknown) }))),
            }),
        );
        const files = parsed.files;
        if (!files) return null;
        for (const quality of QUALITIES) {
            const url = files[quality]?.url;
            if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
                return compact({ url, title: typeof parsed.title === 'string' ? parsed.title : undefined });
            }
        }
        return null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = {
        'User-Agent':
            'Mozilla/5.0 (Linux; U; Android 2.2.1; en-us; Nexus One Build/FRG83) AppleWebKit/533.1 (KHTML, like Gecko) Version/4.0 Mobile',
    };

    let mobileId = extractPuls4MobileIdFromUrl(ctx.url);
    if (!mobileId) {
        const urlPart = extractPuls4UrlPart(ctx.url);
        if (!urlPart) {
            return { success: false, error: 'Puls4Com: could not parse URL' };
        }
        const pageResp = await fetchWithTimeout(`https://www.puls4.com/api/json-fe/page/${urlPart}`, {
            jar: ctx.jar,
            headers,
            timeoutMs: 15000,
        });
        if (!pageResp.ok) {
            return { success: false, error: `Puls4Com: json-fe HTTP ${pageResp.status}` };
        }
        mobileId = extractPuls4MobileIdFromPage(await pageResp.text());
        if (!mobileId) {
            return { success: false, error: 'Puls4Com: video id not found on page' };
        }
    }

    const apiResp = await fetchWithTimeout(`https://www.puls4.com/api/video/single/${mobileId}?version=v4`, {
        jar: ctx.jar,
        headers: {
            ...headers,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
        },
        timeoutMs: 15000,
    });
    if (apiResp.status === 404) {
        return { success: false, error: 'Puls4Com: video not found (HTTP 404)' };
    }
    if (!apiResp.ok) {
        return { success: false, error: `Puls4Com: single HTTP ${apiResp.status}` };
    }

    const body = await apiResp.text();
    if (body.length <= 10) {
        return { success: false, error: 'Puls4Com: video offline or geo-blocked' };
    }

    const media = parsePuls4Single(body);
    if (!media) {
        return { success: false, error: 'Puls4Com: no downloadable quality in API response' };
    }

    const pageUrl = ctx.url;
    return compact({
        success: true,
        url: media.url,
        name: media.title,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
