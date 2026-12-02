/**
 * PandoraTV resolver (pandora.tv).
 * Port of JDownloader's hoster/PandoraTV.java. JD reads `nextVodInfo.flvInfo.flv`, fixes the
 * `/_user////` placeholder, then fetches `cryptKey.ptv` and builds a signed DLPAGE URL with
 * the plugin's key algorithm (`key1`/`key2`).
 */
// JD-SYNC: hoster/PandoraTV.java:86-175, 177-194 (vodInfo JSON, key encryption, DLPAGE)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { decodeUnicodeEscapes } from '../../lib/unpack.ts';

const DLPAGE = 'http://trans-idx.pandora.tv/flvorgx.pandora.tv';
const VODINFO_RE = /nextVodInfo[\t\n\r ]*?=[\t\n\r ]*?(\{[\s\S]*?\});/;
const TYPE2_RE = /^https?:\/\/(?:www\.)?pandora\.tv\/my\.([^/]+)\/(\d+)/i;

export interface PandoraVodInfo {
    title?: string;
    filesize?: number;
    flv?: string;
}

/** `nextVodInfo` JSON -> flvInfo (`PandoraTV.java:103-114`). */
export function parsePandoraVodInfo(html: string): PandoraVodInfo | null {
    const raw = VODINFO_RE.exec(html)?.[1];
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as { flvInfo?: PandoraVodInfo };
        return parsed.flvInfo ?? null;
    } catch {
        return null;
    }
}

/** `http://pandora.tv/my.<user>/<id>` -> canonical video.ptv URL (`PandoraTV.java:73-79`). */
export function buildPandoraContentUrl(rawUrl: string): string {
    const m = TYPE2_RE.exec(rawUrl);
    if (!m) return rawUrl;
    return `http://en.channel.pandora.tv/channel/video.ptv?ch_userid=${m[1]}&prgid=${m[2]}&ref=cate`;
}

function keyRandomCreate(mod: string, k: number, num: number, rnd: () => number): string {
    let value = Math.floor(rnd() * num);
    if (mod === 'jjak') {
        if (k === 0) {
            const parity = value % 2;
            value = parity === 0 ? parity : value - 1;
        }
    } else {
        const parity = value % 2;
        value = parity === 0 ? value + 1 : parity;
    }
    let out = value.toString(16);
    if (out.length < 2) out = `0${out}`;
    return out;
}

/** `skipAndEncryption()` (`PandoraTV.java:182`, inner function). */
function skipAndEncryption(elapsedSeconds: number, rnd: () => number): string[] {
    const randomByte = keyRandomCreate('hol', 0, 256, rnd);
    const lapse = elapsedSeconds.toString(16).padStart(4, '0');
    const hi = (Number(`0x${lapse.slice(0, 2)}`) ^ 0xfa).toString(16).padStart(2, '0');
    const lo = (Number(`0x${lapse.slice(2, 4)}`) ^ 0xce).toString(16).padStart(2, '0');
    const digits = `${hi}${lo}`;
    const codes = ['11', '10', '01', '00'];
    const pairs = digits.split('').map((val, i) => ({ cod: codes[i], val }));
    for (let i = 0; i < pairs.length; i++) {
        const swap = Math.floor(rnd() * pairs.length);
        const tmp = pairs[i];
        pairs[i] = pairs[swap];
        pairs[swap] = tmp;
    }
    const shuffled = pairs.map((p) => p.val).join('');
    const codeBits = pairs.map((p) => p.cod).join('');
    const xor = Number.parseInt(codeBits, 2) ^ 0xa7;
    return [randomByte, xor.toString(16), shuffled.slice(0, 2), shuffled.slice(2, 4)];
}

/** Signed query string (`PandoraTV.java:177-194`); `rnd` is injectable for tests. */
export function buildPandoraKeyQuery(keyOne: string, rnd: () => number = Math.random, elapsedSeconds = 0): string {
    const r = skipAndEncryption(elapsedSeconds, rnd);
    const values = new Array<string>(13).fill('');
    const chunkHex: string[][] = [];
    let keyIndex = 0;
    for (let c = 0; c < 7; c++) {
        const chunk = keyOne.substr(8 * c, 8);
        let acc: number | undefined;
        const hexes: string[] = [];
        for (let j = 0; j < 4; j++) {
            const hex = `0x${chunk.substr(2 * j, 2)}`;
            if (acc === undefined) {
                acc = Number(hex) ^ Number(`0x${r[keyIndex]}`);
                keyIndex++;
                if (keyIndex > 3) keyIndex = 0;
            } else {
                acc ^= Number(hex);
            }
            hexes.push(hex);
        }
        values[c + 5] = (acc ?? 0).toString(16);
        chunkHex.push(hexes);
    }
    keyIndex = 0;
    for (let col = 0; col < 4; col++) {
        let acc: number | undefined;
        for (const hexes of chunkHex) {
            const hex = hexes[col];
            if (acc === undefined) {
                acc = Number(hex) ^ Number(`0x${r[keyIndex]}`);
                keyIndex++;
                if (keyIndex > 3) keyIndex = 0;
            } else {
                acc ^= Number(hex);
            }
        }
        values[col + 1] = (acc ?? 0).toString(16);
    }
    for (let i = 1; i < 12; i++) {
        if (values[i].length < 2) values[i] = `0${values[i]}`;
    }
    const key2 =
        `${r[0]}${r[1]}${r[2]}${r[3]}` +
        `${values[11]}${values[1]}${values[10]}${values[2]}${values[9]}${values[3]}` +
        `${values[8]}${values[4]}${values[7]}${values[6]}${values[5]}`;
    return `?key1=${keyOne}&key2=${key2.toUpperCase()}&ft=FC`;
}

/** `makeCookie(length)` from the JD script: timestamp + one random digit per character. */
export function makePandoraCookie(length: number, rnd: () => number = Math.random, now = Date.now()): string {
    let value = now.toString();
    for (let i = 0; i < length; i++) value += `${rnd()}`.charAt(2);
    return value;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const contentUrl = buildPandoraContentUrl(ctx.url);
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Referer: contentUrl };
    const resp = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'PandoraTV: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `PandoraTV: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || contentUrl;
    const html = await resp.text();
    const info = parsePandoraVodInfo(html);
    if (!info?.title || !info.filesize) {
        return { success: false, error: 'PandoraTV: video not found (invalid nextVodInfo)' };
    }

    let urlpath: string | null = null;
    if (info.flv) {
        urlpath = /(\/[^/]+\/_user\/\/\/\/.+)/.exec(info.flv)?.[1] ?? null;
    } else {
        urlpath = /var vod = "http.*?\.tv(.*?)"/.exec(html)?.[1] ?? null;
    }
    if (!urlpath) {
        return { success: false, error: 'PandoraTV: could not determine media path' };
    }

    const userid = /ch_userid=([A-Za-z0-9]+)/.exec(contentUrl)?.[1];
    if (!userid || userid.length < 2) {
        return { success: false, error: 'PandoraTV: missing ch_userid' };
    }
    if (urlpath.includes('/_user////')) {
        urlpath = urlpath.replace('/_user////', `/_user/${userid[0]}/${userid[1]}/${userid}/`);
    }

    const origin = new URL(pageUrl).origin;
    const dummy = 10000 + Math.floor(Math.random() * 40000);
    const keyResp = await fetchWithTimeout(`${origin}/channel/cryptKey.ptv?dummy=${dummy}?`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (!keyResp.ok) {
        return { success: false, error: `PandoraTV: cryptKey HTTP ${keyResp.status}` };
    }
    const keyOne = /"([^"]+)"/.exec(await keyResp.text())?.[1];
    if (!keyOne) {
        return { success: false, error: 'PandoraTV: could not read crypt key' };
    }
    ctx.jar.set('PCID', makePandoraCookie(10));
    ctx.jar.set('RC', makePandoraCookie(10));

    const country = ctx.jar.get('ipCountry');
    if (!country) {
        return { success: false, error: 'PandoraTV: missing ipCountry cookie' };
    }
    const keys = buildPandoraKeyQuery(keyOne);
    const playResp = await fetchWithTimeout(
        `${DLPAGE}${urlpath}${keys}&class=normal&country=${encodeURIComponent(country)}&skip=0&method=differ`,
        { jar: ctx.jar, headers, timeoutMs: 15000 },
    );
    if (!playResp.ok) {
        return { success: false, error: `PandoraTV: playback HTTP ${playResp.status}` };
    }
    const playBody = await playResp.text();
    if (/error/i.test(playBody)) {
        return { success: false, error: 'PandoraTV: playback request rejected' };
    }
    const dllink = /"([^"]+)"/.exec(playBody)?.[1];
    if (!dllink) {
        return { success: false, error: 'PandoraTV: no media URL in playback response' };
    }
    return {
        success: true,
        url: dllink,
        name: `${decodeUnicodeEscapes(info.title)}.flv`,
        referer: pageUrl,
    };
}
