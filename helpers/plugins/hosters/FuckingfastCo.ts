import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseFuckingfastHtml(html: string): string | null {
    const m = /window\.open\(\s*["'](https?:\/\/fuckingfast\.co\/dl\/[^"']+)["']\s*\)/i.exec(html);
    return m?.[1] ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const cleanUrl = ctx.url.split('#')[0] ?? ctx.url;
    const resp = await fetchWithTimeout(cleanUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'FuckingfastCo: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `FuckingfastCo: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const title = extractPageTitle(html);
    const dlUrl = parseFuckingfastHtml(html);
    if (dlUrl) {
        return compact({
            success: true,
            url: dlUrl,
            name: title,
            referer: cleanUrl,
            headers: { Referer: cleanUrl },
        });
    }

    return { success: false, error: 'FuckingfastCo: download link not found on page' };
}
