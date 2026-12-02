/**
 * XtremestreamCo resolver (xtremestream.co|xyz/player/index.php?data=<32 hex>). Port of JDownloader's
 * hoster/XtremestreamCo.java for the no-referrer case mpv always hits. Auto mode: first the pervm1 page tokens and the
 * download.xtremestream.xyz `link` (official download), then the player's XSFTK token drives the castsign/castmaster
 * HLS flow (2160 preferred, else highest bandwidth). The legacy xs1.php playlist fallback (AES key behind an X-XS-P
 * header) is not reproduced.
 */
// JD-SYNC: hoster/XtremestreamCo.java:109-272, 274-286

import { unescapeHtml } from '../../lib/html.ts';
import { type CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../hls_master.ts';

const TUBE_REFERER = 'https://tube.perverzija.com/';
const PREFERRED_HEIGHT = 2160; // JD default quality "BEST"
const TIMEOUT_MS = 15000;

interface Stream {
    url: string;
    referer: string;
}

export function xtremestreamPlayerToken(html: string): string | null {
    return /XSFTK\.boot\("[^"]+"\s*,\s*"([^"]+)"/i.exec(html)?.[1] ?? null;
}

export function pickXtremestreamVariant(master: string, baseUrl: string): string | null {
    const variants = parseHlsMaster(master, baseUrl);
    return (variants.find((v) => v.height === PREFERRED_HEIGHT) ?? pickBestHlsVariant(variants))?.url ?? null;
}

async function officialLink(fid: string, jar: CookieJar): Promise<Stream | null> {
    const pervm = await fetchWithTimeout(`https://pervm1.xtremestream.co/p/${fid}`, {
        jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: 'https://glasbanjaluke.net/' },
        timeoutMs: TIMEOUT_MS,
    });
    const page = await pervm.text();
    const folder = /folder:\s*"([^"]+)/i.exec(page)?.[1];
    const xtremestream = /xtremestream:\s*"([^"]+)/i.exec(page)?.[1];
    const token = /token=([^"&]+)/i.exec(page)?.[1];
    if (!folder || !xtremestream || !token) return null;
    const query = [
        `folder=${encodeURIComponent(folder)}`,
        `xtremestream=${encodeURIComponent(xtremestream)}`,
        `token=${encodeURIComponent(unescapeHtml(token))}`,
    ].join('&');
    const resp = await fetchWithTimeout(`https://download.xtremestream.xyz/generateLinkForPlayer?${query}`, {
        jar,
        method: 'POST',
        body: JSON.stringify({ folder, xtremestream }),
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            'Content-Type': 'application/json',
            Accept: '*/*',
            Referer: TUBE_REFERER,
        },
        timeoutMs: TIMEOUT_MS,
    });
    const data = (await resp.json()) as { link?: unknown };
    if (typeof data.link !== 'string' || data.link === '') return null;
    return { url: data.link, referer: `https://${xtremestream}.xtremestream.co/` };
}

async function streamLink(fid: string, origin: string, playerHtml: string, jar: CookieJar): Promise<Stream | null> {
    const token = xtremestreamPlayerToken(playerHtml);
    if (!token) return null;
    const apiBase = `${origin}/player/proto_api.php?data=${fid}&vt=${encodeURIComponent(token)}`;
    const headers = { 'User-Agent': DEFAULT_USER_AGENT, Referer: `${origin}/` };
    const sigResp = await fetchWithTimeout(`${apiBase}&op=castsign`, {
        jar,
        headers: { ...headers, 'X-XS-P': '1' },
        timeoutMs: TIMEOUT_MS,
    });
    const sig = (await sigResp.text()).trim();
    if (!sig) return null;
    const master = await fetchWithTimeout(`${apiBase}&ct=${encodeURIComponent(sig)}&op=castmaster`, {
        jar,
        headers,
        timeoutMs: TIMEOUT_MS,
    });
    const url = pickXtremestreamVariant(await master.text(), master.url || apiBase);
    return url ? { url, referer: `${origin}/` } : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /data=([a-f0-9]{32})/i.exec(ctx.url)?.[1];
    const origin = /^https?:\/\/[^/]+/i.exec(ctx.url)?.[0];
    if (!fid || !origin) return { success: false, error: 'XtremestreamCo: unsupported URL' };
    const player = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: TUBE_REFERER },
        timeoutMs: TIMEOUT_MS,
    });
    const playerHtml = await player.text();
    if (player.status === 404 || playerHtml.length <= 100) {
        return { success: false, error: 'XtremestreamCo: video not found' };
    }
    let stream: Stream | null = null;
    try {
        stream = await officialLink(fid, ctx.jar);
    } catch {
        stream = null; // JD auto mode falls back to the stream download
    }
    stream ??= await streamLink(fid, origin, playerHtml, ctx.jar).catch(() => null);
    if (!stream) return { success: false, error: 'XtremestreamCo: no playable stream found' };
    return { success: true, url: stream.url, referer: stream.referer, headers: { Referer: stream.referer } };
}
