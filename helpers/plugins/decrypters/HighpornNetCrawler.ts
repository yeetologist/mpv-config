/**
 * HighpornNetCrawler decrypter (highporn.net, tanix.net, japanhub.net, thatav.net, javhub.net).
 * Port of JDownloader's decrypter/HighpornNetCrawler.java with the play API from hoster/HighpornNet.java:
 * - "file": "<mp4>" on the page is a single direct item (Java lines 126-134).
 * - Each data-src video id is turned into its direct URL through play.openhub.tv (requestPlayUrl, HighpornNet.java
 *   147-155). JD defers these to highporndecrypted:// links; here they are resolved now, so no item points back at
 *   a page this decrypter would crawl again.
 * - javhub.net play buttons go through the site's /playapi with base58 payloads (HighpornNet.java 161-172, 197-228).
 * - Not reproduced: JD's single-video layout (no data-src ids), which JD itself only finishes via /play.php.
 */
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const PLAYURL_ALPHABET = '789ABCDEFGHJKLNMPQRSTUVWX23456YZabcdefghijkmnopqrstuvwxyz1';
const PLAYAPI_RESPONSE_ALPHABET = 'efghijkmnopqrstuvwxyz1789ABCDEFGHJKLNMPQRSTUVWX23456YZabcd';
const PLAYAPI_REQUEST_ALPHABET = 'JKLNMPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789ABCDEFGH';
const SITE_RE = /(^|\.)(highporn\.net|tanix\.net|japanhub\.net|thatav\.net|javhub\.net)$/i;
const FORM = 'application/x-www-form-urlencoded';

function bytesToBigInt(data: Uint8Array): bigint {
    let value = BigInt(0);
    for (const b of data) value = (value << BigInt(8)) + BigInt(b);
    return value;
}

function bigIntToBytes(value: bigint): Uint8Array {
    let hex = value.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
}

export function base58Decode(input: string, alphabet: string): Uint8Array {
    const base = BigInt(alphabet.length);
    let value = BigInt(0);
    for (const ch of input) {
        const digit = alphabet.indexOf(ch);
        if (digit < 0) throw new Error('Unexpected encoded response');
        value = value * base + BigInt(digit);
    }
    return bigIntToBytes(value);
}

export function base58Encode(data: Uint8Array, alphabet: string): string {
    const base = BigInt(alphabet.length);
    let value = bytesToBigInt(data);
    let out = '';
    while (value > BigInt(0)) {
        out = alphabet.charAt(Number(value % base)) + out;
        value /= base;
    }
    return out;
}

function decodeUrl(encoded: string, alphabet: string): string {
    const text = new TextDecoder().decode(base58Decode(encoded.trim(), alphabet));
    if (!text.startsWith('http')) throw new Error('Unexpected playurl response');
    return text;
}

export function decodeHighpornPlayUrl(encoded: string): string {
    return decodeUrl(encoded, PLAYURL_ALPHABET);
}

export function extractHighpornFileUrl(html: string): string | undefined {
    const raw = /"file":\s*"(https?:\/\/[^<>"]+\.mp4[^<>"]+)/.exec(html)?.[1];
    return raw ? unescapeHtml(raw.replace(/\\\//g, '/')) : undefined;
}

export function extractHighpornIds(html: string): string[] {
    return [...html.matchAll(/data-src\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
}

export function extractJavhubButtons(html: string): { id: string; label: string }[] {
    return [...html.matchAll(/<button[^>]*class="[^"]*playbtn[^"]*"[^>]*data-src="([^"]+)"[^>]*>(.*?)<\/button>/g)].map(
        (m) => ({
            id: m[1],
            label: unescapeHtml(m[2].replace(/<[^>]+>/g, ' '))
                .replace(/\s+/g, ' ')
                .trim(),
        }),
    );
}

async function requestPlayUrl(referer: string, videoId: string): Promise<string> {
    const resp = await fetchWithTimeout(`https://play.openhub.tv/playurl?random=${Math.floor(Date.now() / 1000)}`, {
        method: 'POST',
        body: new URLSearchParams({ v: videoId, s: 'highporn' }).toString(),
        headers: { Referer: referer, 'Content-Type': FORM },
        timeoutMs: 15000,
    });
    if (!resp.ok) throw new Error(`playurl HTTP ${resp.status}`);
    return decodeHighpornPlayUrl(await resp.text());
}

async function requestPlayApiUrl(sourceUrl: string, videoId: string): Promise<string> {
    const payload = base58Decode(videoId, PLAYAPI_RESPONSE_ALPHABET);
    const resp = await fetchWithTimeout(`https://${new URL(sourceUrl).host}/playapi`, {
        method: 'POST',
        body: `data=${encodeURIComponent(base58Encode(payload, PLAYAPI_REQUEST_ALPHABET))}`,
        headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: sourceUrl, 'Content-Type': FORM },
        timeoutMs: 15000,
    });
    if (!resp.ok) throw new Error(`playapi HTTP ${resp.status}`);
    const data = JSON.parse(await resp.text()) as { playurl?: unknown };
    if (typeof data.playurl !== 'string') throw new Error('playapi returned no playurl');
    return decodeUrl(data.playurl, PLAYAPI_RESPONSE_ALPHABET);
}

async function crawlJavhub(
    ctx: PluginContext,
    contenturl: string,
    pageUrl: string,
    html: string,
): Promise<DecrypterResult> {
    const title = unescapeHtml(
        /<title>\s*Watch Free Jav\s+(.*?)\s+from Javhub/i.exec(html)?.[1] ??
            /\/play\/[^/]+\/([^/?#]+)/.exec(contenturl)?.[1] ??
            /\/(?:play|video)\/([A-Za-z0-9_-]+)/.exec(contenturl)?.[1] ??
            '',
    ).trim();
    const buttons = extractJavhubButtons(html);
    if (buttons.length === 0) return { success: false, error: `${ctx.entry.id}: no play buttons found` };
    const items: CrawlItem[] = [];
    for (const b of buttons) {
        try {
            const url = await requestPlayApiUrl(contenturl, b.id);
            items.push({ url, name: `${title}${b.label ? `_${b.label}` : ''}.mp4`, referer: pageUrl });
        } catch {
            // one broken button should not drop the rest of the set
        }
    }
    if (items.length === 0) return { success: false, error: 'HighpornNetCrawler: no playable stream found' };
    return { success: true, title, items };
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const contenturl = ctx.url.replace(/www\./i, '');
    const videoId = /\/(?:play|video)\/([A-Za-z0-9_-]+)/.exec(contenturl)?.[1];
    const resp = await fetchWithTimeout(contenturl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const pageUrl = resp.url || contenturl;
    if (!SITE_RE.test(new URL(pageUrl).hostname)) return { success: true, items: [{ url: pageUrl }] };
    if (resp.status === 404 || pageUrl.includes('/error/video_missing')) {
        return { success: false, error: 'HighpornNetCrawler: video offline or removed' };
    }
    const html = await resp.text();
    if (videoId && !pageUrl.includes(videoId)) {
        return { success: false, error: 'HighpornNetCrawler: video offline or removed' };
    }
    if (new URL(contenturl).hostname.endsWith('javhub.net')) return crawlJavhub(ctx, contenturl, pageUrl, html);

    const title = unescapeHtml(
        /property\s*=\s*"og:title" content="([^<>"]+)"/.exec(html)?.[1] ?? /video\/(.+)/.exec(contenturl)?.[1] ?? '',
    ).trim();
    const file = extractHighpornFileUrl(html);
    if (file) return { success: true, title, items: [{ url: file, name: `${title}.mp4`, referer: pageUrl }] };

    const ids = extractHighpornIds(html);
    if (ids.length === 0) {
        return { success: false, error: 'HighpornNetCrawler: single-video layout not supported' };
    }
    const pad = String(ids.length).length;
    const items: CrawlItem[] = [];
    for (const [i, id] of ids.entries()) {
        try {
            const url = await requestPlayUrl(pageUrl, id);
            items.push({ url, name: `${title}_${String(i + 1).padStart(pad, '0')}.mp4`, referer: pageUrl });
        } catch {
            // skip ids the play API refuses
        }
    }
    if (items.length === 0) return { success: false, error: 'HighpornNetCrawler: no playable stream found' };
    return { success: true, title, items };
}
