/**
 * AnimeUltimeNet resolver (anime-ultime.net).
 * Port of JDownloader's hoster/AnimeUltimeNet.java: GET the `/info-0-1/<id>`
 * page, then POST `/ddl/authorized_download.php` with `idfile`/`type=orig`
 * until the JSON response carries a `link` field.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractAnimeUltimeFid(url: string): string | null {
    return /\/info-0-1\/(\d+)/.exec(url)?.[1] ?? /\/ddl\/(\d+)\//.exec(url)?.[1] ?? null;
}

export function parseAnimeUltimePremium(html: string, fid: string): string | null {
    const re = new RegExp(`(/ddl/${fid}/orig/[^/#"]+)`);
    return re.exec(html)?.[1] ?? null;
}

export function parseAnimeUltimeLinkJson(json: string): string | null {
    try {
        const parsed = JSON.parse(json) as { link?: unknown };
        if (typeof parsed.link === 'string' && /^https?:\/\//i.test(parsed.link)) return parsed.link;
    } catch {
        // Not JSON.
    }
    return null;
}

async function postAuthorized(
    origin: string,
    fid: string,
    jar: PluginContext['jar'],
    referer: string,
): Promise<string> {
    const resp = await fetchWithTimeout(`${origin}/ddl/authorized_download.php`, {
        jar,
        method: 'POST',
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: referer,
        },
        body: `idfile=${encodeURIComponent(fid)}&type=orig`,
        timeoutMs: 15000,
    });
    return await resp.text();
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractAnimeUltimeFid(ctx.url);
    if (!fid) return { success: false, error: 'AnimeUltimeNet: file id not found in URL' };

    const origin = 'https://www.anime-ultime.net';
    const infoUrl = `${origin}/info-0-1/${fid}`;
    const page = await fetchWithTimeout(infoUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (page.status === 404) {
        return { success: false, error: 'AnimeUltimeNet: video not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `AnimeUltimeNet: HTTP ${page.status}` };
    }
    const html = await page.text();
    if (/>\s*0 vostfr streaming\s*</i.test(html)) {
        return { success: false, error: 'AnimeUltimeNet: video offline' };
    }

    const pageUrl = page.url || infoUrl;
    const premium = parseAnimeUltimePremium(html, fid);
    if (premium) {
        return {
            success: true,
            url: new URL(premium, pageUrl).toString(),
            referer: pageUrl,
            headers: { Referer: pageUrl },
        };
    }

    let link = parseAnimeUltimeLinkJson(await postAuthorized(origin, fid, ctx.jar, pageUrl));
    if (!link) {
        // JD sleeps for the returned `wait` seconds then POSTs again; without a timer we retry once.
        link = parseAnimeUltimeLinkJson(await postAuthorized(origin, fid, ctx.jar, pageUrl));
    }
    if (!link) {
        return {
            success: false,
            error: 'AnimeUltimeNet: authorized_download.php returned no link (pre-download wait?)',
        };
    }
    return { success: true, url: link, referer: pageUrl, headers: { Referer: pageUrl } };
}
