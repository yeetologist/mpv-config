import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { sniffMediaUrl } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

export function streamclSlug(url: string): string | undefined {
    return /\/play\/([A-Za-z0-9]+)\.html/.exec(url)?.[1];
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const slug = streamclSlug(ctx.url);
    if (!slug) return { success: false, error: 'StreamclClick: unrecognised URL' };
    const api = await fetchWithTimeout(`${new URL(ctx.url).origin}/stream/play`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: ctx.url,
        },
        body: `slug=${slug}`,
        timeoutMs: 15000,
    });
    const text = await api.text();
    let title: unknown;
    try {
        title = schema.read(schema.parse(text), schema.object({ name: schema.optional(schema.unknown) })).name;
    } catch {
        return { success: false, error: 'StreamclClick: video not found' };
    }
    if (api.status === 404) return { success: false, error: 'StreamclClick: video not found (HTTP 404)' };

    const sniffed = await sniffMediaUrl(ctx.url, { timeoutMs: 15000, referer: ctx.url });
    if (!sniffed.url) {
        return {
            success: false,
            error: `StreamclClick: no HLS stream sniffed${sniffed.error ? ` (${sniffed.error})` : ''}`,
        };
    }
    return compact({
        success: true,
        url: sniffed.url,
        name: typeof title === 'string' && title ? `${title}.mp4` : undefined,
        referer: sniffed.headers?.Referer || ctx.url,
        headers: sniffed.headers,
    });
}
