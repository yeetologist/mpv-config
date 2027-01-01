import { createHash } from 'node:crypto';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const AUDIO_QUALITIES = ['hMusic', 'mMusic', 'lMusic', 'bMusic'];
const VIDEO_QUALITIES = ['1080', '720', '360', '240'];
const DFSID_KEY = Buffer.from('3go8&$8*3*3h0k(2)2', 'utf8');

export function extractMusic163Id(url: string): string | null {
    return /(?:song|mv)\?id=(\d+)|\/(\d+)$/.exec(url)?.slice(1).find(Boolean) ?? null;
}

export function isMusic163Mv(url: string): boolean {
    return /\/mv\?id=\d+/.test(url);
}

export function encryptMusic163DfsId(dfsid: string): string {
    const data = Buffer.from(dfsid, 'utf8');
    const xored = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) {
        xored[i] = data.readUInt8(i) ^ DFSID_KEY.readUInt8(i % DFSID_KEY.length);
    }
    const md5 = createHash('md5').update(xored).digest();
    return md5.toString('base64').replace(/\//g, '_').replace(/\+/g, '-');
}

export function buildMusic163Mp3Url(dfsid: string): string {
    return `http://m9.music.126.net/${encryptMusic163DfsId(dfsid)}/${dfsid}.mp3`;
}

export function parseMusic163SongDfsId(json: string): string | null {
    try {
        const parsed = schema.read(
            schema.parse(json),
            schema.object({ songs: schema.optional(schema.array(schema.dictionary(schema.unknown))) }),
        );
        const song = parsed.songs?.[0];
        if (!song) return null;
        for (const quality of AUDIO_QUALITIES) {
            const dfsid = schema.tryRead(
                song[quality],
                schema.object({ dfsId: schema.union([schema.text, schema.number]) }),
            )?.dfsId;
            if (typeof dfsid === 'number' && dfsid > 0) return String(dfsid);
            if (typeof dfsid === 'string' && /^\d+$/.test(dfsid) && dfsid !== '0') return dfsid;
        }
        return null;
    } catch {
        return null;
    }
}

export function parseMusic163MvUrl(json: string): string | null {
    try {
        const parsed = schema.read(
            schema.parse(json),
            schema.object({
                data: schema.optional(schema.object({ brs: schema.optional(schema.dictionary(schema.unknown)) })),
            }),
        );
        const brs = parsed.data?.brs;
        if (!brs) return null;
        for (const quality of VIDEO_QUALITIES) {
            const url = brs[quality];
            if (typeof url === 'string' && /^https?:\/\//i.test(url)) return url;
        }
        return null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const id = extractMusic163Id(ctx.url);
    if (!id) {
        return { success: false, error: 'Music163Com: content id not found in URL' };
    }

    const headers = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: 'http://music.163.com/',
    };

    if (isMusic163Mv(ctx.url)) {
        const api = `http://music.163.com/api/mv/detail?id=${id}&type=mp4`;
        const resp = await fetchWithTimeout(api, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) {
            return { success: false, error: `Music163Com: MV API HTTP ${resp.status}` };
        }
        const url = parseMusic163MvUrl(await resp.text());
        if (!url) return { success: false, error: 'Music163Com: no MV stream in detail response' };
        return { success: true, url, name: `${id}.mp4`, referer: 'http://music.163.com/', headers };
    }

    const api = `http://music.163.com/api/song/detail/?id=${id}&ids=%5B${id}%5D`;
    const resp = await fetchWithTimeout(api, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `Music163Com: song API HTTP ${resp.status}` };
    }
    const dfsid = parseMusic163SongDfsId(await resp.text());
    if (!dfsid) return { success: false, error: 'Music163Com: no downloadable quality in song detail response' };
    return {
        success: true,
        url: buildMusic163Mp3Url(dfsid),
        name: `${id}.mp3`,
        referer: 'http://music.163.com/',
        headers,
    };
}
