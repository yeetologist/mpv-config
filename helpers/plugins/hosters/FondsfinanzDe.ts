/**
 * FondsfinanzDe resolver (fondsfinanz.de).
 * Port of JDownloader's hoster/FondsfinanzDe.java:84-108: load the film page, then
 * follow /film/redirect/index?popup=1 to the amazonaws host and swap /index.php for /video.mp4.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD only accepts redirects whose URL contains an amazonaws date directory. */
export function buildFondsfinanzVideoUrl(redirectUrl: string): string | null {
    const date = /amazonaws\.com\/(\d{4}-\d{2}-\d{2})/.exec(redirectUrl)?.[1];
    if (!date) return null;
    return redirectUrl.replace('/index.php', '/video.mp4');
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'FondsfinanzDe: video not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `FondsfinanzDe: HTTP ${page.status}` };
    }
    const html = await page.text();
    if (/>\s*Fehlercode 404/.test(html)) {
        return { success: false, error: 'FondsfinanzDe: video offline or removed' };
    }

    const pageUrl = page.url || ctx.url;
    const origin = new URL(ctx.url).origin;
    const redirect = await fetchWithTimeout(`${origin}/film/redirect/index?popup=1`, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl },
        timeoutMs: 15000,
    });
    if (redirect.status === 404) {
        return { success: false, error: 'FondsfinanzDe: video not found (HTTP 404)' };
    }
    const videoUrl = buildFondsfinanzVideoUrl(redirect.url || '');
    if (!videoUrl) {
        return { success: false, error: 'FondsfinanzDe: redirect did not reach amazonaws' };
    }

    const title = /<title>([^<>"]*?)<\/title>/i.exec(html)?.[1]?.trim();
    return {
        success: true,
        url: videoUrl,
        name: title,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
