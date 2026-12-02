/**
 * PlayhydraxCom resolver (playhydrax.com, abyss.to, abysscdn.com). Port of JDownloader's hoster/PlayhydraxCom.java:
 * `const datas` (base64 JSON) carries an AES-CTR encrypted media document keyed by md5("user_id:slug:md5_id");
 * the largest status-true source is then streamed by JD in 2 MiB chunks from token-signed /sora/ URLs. A one-chunk
 * source is returned as that URL; larger ones fall back to the Playwright media sniffer.
 * shortcut: multi-chunk sources need JD's segment stitching, which one mpv URL cannot express; upgrade if stream_proxy gains it.
 */
// JD-SYNC: hoster/PlayhydraxCom.java:201-203, 224-266, 309-325

import { createCipheriv, createHash } from 'node:crypto';
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { sniffMediaUrl } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const CHUNK_SIZE = 2097152;
const PLAYER_REFERER = 'https://playhydrax.com/';

export interface PlayhydraxSource {
    domain: string;
    md5Id: string;
    resId: number;
    size: number;
}

/** AES-CTR as JD runs it: 32 ASCII key bytes (AES-256), the first 16 key bytes as the counter block. */
export function aesCtr(input: Buffer, keyAscii: string): Buffer {
    const key = Buffer.from(keyAscii, 'latin1');
    const cipher = createCipheriv('aes-256-ctr', key, key.subarray(0, 16));
    return Buffer.concat([cipher.update(input), cipher.final()]);
}

function md5Hex(input: Buffer | string): string {
    return createHash('md5').update(input).digest('hex');
}

export function pickPlayhydraxSource(html: string): PlayhydraxSource | undefined {
    const b64 = /const datas = "([^"]+)"/.exec(html)?.[1];
    if (!b64) return undefined;
    const datas = JSON.parse(Buffer.from(b64, 'base64').toString('latin1')) as {
        user_id?: number;
        slug?: string;
        md5_id?: number | string;
        media?: string;
    };
    const md5Id = String(datas.md5_id);
    const key = md5Hex(`${datas.user_id}:${datas.slug}:${md5Id}`);
    const media = JSON.parse(aesCtr(Buffer.from(datas.media ?? '', 'latin1'), key).toString('utf8')) as {
        mp4?: { sources?: { status?: boolean; size?: number; res_id?: number; sub?: string }[]; domains?: string[] };
    };
    const domains = media.mp4?.domains ?? [];
    let best: { status?: boolean; size?: number; res_id?: number; sub?: string } | undefined;
    for (const s of media.mp4?.sources ?? []) {
        if (s.status === true && (!best || (s.size ?? 0) > (best.size ?? 0))) best = s;
    }
    if (!best || domains.length === 0) return undefined;
    const size = best.size ?? 0;
    const sub = best.sub;
    const domain =
        (sub !== undefined ? domains.find((d) => d.includes(sub)) : undefined) ?? domains[size % domains.length];
    return { domain, md5Id, resId: best.res_id ?? 0, size };
}

/** JD's token-signed URL for chunk @index of a source (mirrors PlayhydraxCom.buildChunkUrl). */
export function playhydraxChunkUrl(src: PlayhydraxSource, index: number): string {
    const path = `/mp4/${src.md5Id}/${src.resId}/${src.size}/${CHUNK_SIZE}/${index}`;
    const digits = Buffer.from([...String(src.size)].map((c) => c.charCodeAt(0) - 48));
    const inner = aesCtr(Buffer.from(path, 'utf8'), md5Hex(digits)).toString('base64').replace(/=/g, '');
    const token = Buffer.from(inner, 'ascii').toString('base64').replace(/=/g, '');
    return `https://${src.domain}/sora/${src.size}/${token}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Referer: ctx.url };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) return { success: false, error: 'PlayhydraxCom: video not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `PlayhydraxCom: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    let src: PlayhydraxSource | undefined;
    try {
        src = pickPlayhydraxSource(html);
    } catch {
        src = undefined;
    }
    if (src && src.size > 0 && src.size <= CHUNK_SIZE) {
        const playerHeaders = { Referer: PLAYER_REFERER, Origin: 'https://playhydrax.com' };
        return {
            success: true,
            url: playhydraxChunkUrl(src, 0),
            name: title,
            referer: PLAYER_REFERER,
            headers: playerHeaders,
        };
    }
    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    const sniffed = await sniffMediaUrl(pageUrl, { timeoutMs: 12000, referer: pageUrl });
    if (sniffed.url) return { success: true, url: sniffed.url, name: title || sniffed.title, referer: pageUrl };
    return { success: false, error: 'PlayhydraxCom: no playable sources found' };
}
