/**
 * StileProjectCom resolver (stileproject.com and sister sites). Port of JDownloader's hoster/StileProjectCom.java.
 * The KVS player lists its streams as `<name>_text : 'Np'` / `<name> : '<url>'` pairs; obfuscated `function/0/...`
 * URLs are decrypted with the page's `license_code` (lib/unpack.ts decryptKvsUrl). The highest quality wins. Legacy
 * `<source>` / `desktopFile` markup and the `/getcdnurl/` POST are tried in JD's order.
 */
// JD-SYNC: hoster/StileProjectCom.java:145-241, 248-278, 295-383 (KVS decrypt in lib/unpack.ts)

import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { decryptKvsUrl } from '../../lib/unpack.ts';

const PATTERN_EMBED = /\/embed\/(\d+)/i;
const PATTERN_NORMAL = /\/video\/([a-z0-9\-_]+)-(\d+)\.html/i;
const PATTERN_NORMAL2 = /\/videos\/(\d+)\/([a-z0-9\-_]+)\/?/i;

export function stileTitle(url: string): string | undefined {
    const slug = PATTERN_NORMAL.exec(url)?.[1] ?? PATTERN_NORMAL2.exec(url)?.[2];
    return slug ? slug.replace(/-/g, ' ').trim() : undefined;
}

function absolute(raw: string, base: string): string | undefined {
    try {
        return new URL(raw, base).toString();
    } catch {
        return undefined;
    }
}

function decryptKvs(raw: string, licenseCode: string | undefined, pageUrl: string): string | undefined {
    if (raw.startsWith('function')) {
        if (!licenseCode) return undefined;
        return absolute(decryptKvsUrl(raw, licenseCode, 16), pageUrl);
    }
    return absolute(raw, pageUrl);
}

/** Highest-quality KVS stream; a quality label with a later duplicate overwrites (JD TreeMap.put). */
export function stileKvsUrl(html: string, pageUrl: string): string | undefined {
    const licenseCode = /license_code\s*:\s*'(.+?)'/.exec(html)?.[1];
    let best: { quality: number; url: string } | undefined;
    for (const m of html.matchAll(/([a-z0-9_]+_text)\s*:\s*'(\d+)p'/gi)) {
        const quality = Number(m[2]);
        const varName = m[1].replace('_text', '');
        const raw = new RegExp(`${varName}\\s*:\\s*'((?:http|/|function/0/)[^<>"']*?)'`, 'i').exec(html)?.[1];
        const url = raw ? decryptKvs(raw, licenseCode, pageUrl) : undefined;
        if (url && (!best || quality >= best.quality)) best = { quality, url };
    }
    if (best) return best.url;
    for (const m of html.matchAll(/(function\/0\/https?:\/\/[A-Za-z0-9.\-/]+\/get_file\/[^<>"']*?)(?:&amp|'|")/g)) {
        const url = decryptKvs(m[1], licenseCode, pageUrl);
        if (url) return url;
    }
    return undefined;
}

export function stileLegacyUrl(html: string, pageUrl: string): string | undefined {
    const raw =
        /<source src="(https?:\/\/[^<>"]+)[^<>]+type='video\/mp4'/i.exec(html)?.[1] ??
        /var desktopFile\s*=\s*'(https?:\/\/[^<>"']+)/.exec(html)?.[1];
    return raw ? absolute(raw, pageUrl) : undefined;
}

/** JD's /getcdnurl/ call for old players: the JSON request is form-encoded exactly as the site expects. */
async function stileCdnUrl(ctx: PluginContext, pageUrl: string, html: string): Promise<string | undefined> {
    const meta = /(VideoFile|VideoMeta)_(\d+)/.exec(html);
    const cb = /\?cb=(\d+)'/.exec(html)?.[1];
    if (!meta || !cb) return undefined;
    const file = `${meta[1]}_${meta[2]}`;
    const request = {
        path: file,
        cb,
        loaderUrl: `http://cdn1.static.atlasfiles.com/player/memberplayer.swf?cb=${cb}`,
        returnType: 'json',
        file,
        htmlHostDomain: 'www.stileproject.com',
        height: '508',
        appdataurl: 'http://www.stileproject.com/getcdnurl/',
        playerOnly: 'true',
        request: 'getAllData',
        width: '640',
    };
    const resp = await fetchWithTimeout(new URL('/getcdnurl/', pageUrl).toString(), {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Referer: `https://www.${ctx.host}`,
        },
        body: `cacheBuster=${Date.now()}&jsonRequest=${encodeURIComponent(JSON.stringify(request))}`,
        timeoutMs: 15000,
    });
    return /"file": "(http:\/\/[^<>"]*?)"/.exec(await resp.text())?.[1];
}

function stileOffline(status: number, html: string): boolean {
    return (
        status === 404 || />\s*404 Error Page/i.test(html) || /video_removed_dmca\.jpg"|error">We're sorry/.test(html)
    );
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `https://www.${ctx.host}` };
    const first = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    let pageUrl = first.url || ctx.url;
    let html = await first.text();
    if (stileOffline(first.status, html)) return { success: false, error: 'StileProjectCom: video offline or removed' };

    if (PATTERN_EMBED.test(pageUrl)) {
        const realPath = PATTERN_NORMAL.exec(html)?.[0];
        const embedId = PATTERN_EMBED.exec(pageUrl)?.[1];
        if (!realPath || !embedId || !realPath.includes(embedId)) {
            return { success: false, error: 'StileProjectCom: video not found' };
        }
        const videoUrl = new URL(realPath, pageUrl).toString();
        const video = await fetchWithTimeout(videoUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        pageUrl = video.url || videoUrl;
        html = await video.text();
        if (stileOffline(video.status, html))
            return { success: false, error: 'StileProjectCom: video offline or removed' };
    }

    const url = stileKvsUrl(html, pageUrl) ?? stileLegacyUrl(html, pageUrl) ?? (await stileCdnUrl(ctx, pageUrl, html));
    if (!url) return { success: false, error: 'StileProjectCom: no download URL found' };
    const title = stileTitle(pageUrl) ?? stileTitle(ctx.url);
    return {
        success: true,
        url,
        name: title ? `${title}.mp4` : undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
