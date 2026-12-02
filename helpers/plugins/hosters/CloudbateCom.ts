/**
 * CloudbateCom resolver. Port of JDownloader's hoster/CloudbateCom.java: the page exposes data-xv/data-mo values that
 * are POSTed to /wp-admin/admin-ajax.php (action=my_xv_mo); the JSON `video` field is an HTML snippet with the <source>.
 */
// JD-SYNC: hoster/CloudbateCom.java:74-127
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function findCloudbateSource(html: string): string | null {
    return (
        /<source src=(?:"|')(https?:\/\/[^<>"']*?)(?:"|')[^>]*?type=(?:"|')(?:video\/)?(?:mp4|flv)(?:"|')/.exec(
            html,
        )?.[1] ?? null
    );
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const ids = /cloudbate\.com\/(?!page\/)([a-z0-9\-_]+)\/([a-z0-9\-_]+)\//i.exec(ctx.url);
    if (!ids) return { success: false, error: 'CloudbateCom: unsupported URL' };
    const urlName = ids[2] ?? '';
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (page.status === 404 || !page.url.includes(urlName)) {
        return { success: false, error: 'CloudbateCom: video not found' };
    }
    const pageUrl = page.url;
    const html = await page.text();
    const xv = /data-xv="([^"]+)"/.exec(html)?.[1];
    const mo = /data-mo="([^"]+)"/.exec(html)?.[1];
    if (!xv || !mo) return { success: false, error: 'CloudbateCom: no video content on page' };

    const ajax = await fetchWithTimeout(new URL('/wp-admin/admin-ajax.php', pageUrl).toString(), {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: pageUrl,
        },
        body: `action=my_xv_mo&post_type=POST&xv=${encodeURIComponent(xv)}&mo=${encodeURIComponent(mo)}`,
        timeoutMs: 15000,
    });
    let video: unknown;
    try {
        video = ((await ajax.json()) as { video?: unknown }).video;
    } catch {
        return { success: false, error: 'CloudbateCom: invalid AJAX response (plugin defect)' };
    }
    const src = typeof video === 'string' ? findCloudbateSource(video) : null;
    if (!src) return { success: false, error: 'CloudbateCom: no mp4 source (plugin defect)' };
    return { success: true, url: src, referer: pageUrl, headers: { Referer: pageUrl } };
}
