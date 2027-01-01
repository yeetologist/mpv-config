import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { inflateSync } from 'node:zlib';
import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import { streamTicket, ticketConfig } from '../../lib/resolver_schemas.ts';
import * as schema from '../../lib/schema.ts';

const SUPPORTED_HOSTS = new Set(['tim-streams.com', 'timst.top', 'timst.cfd']);
const OBFUSCATED_RE = /var _\w+=\[([0-9,]+)\],_\w+=(\d+),_\w+=(\d+)/;
const CFG_RE = /var CFG\s*=\s*(\{.*?\});/;
const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function fetchBytes(url: string, referer = ''): Promise<{ bytes: Uint8Array; finalUrl: string }> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    if (referer) Object.assign(headers, { Referer: referer, Origin: referer.replace(/\/+$/, '') });
    const resp = await fetchWithTimeout(url, { headers, timeoutMs: 15000 });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return { bytes: new Uint8Array(await resp.arrayBuffer()), finalUrl: resp.url || url };
}

export function decodePixelPng(data: Uint8Array): Uint8Array {
    if (data.length < 24) return data;
    for (let i = 0; i < 8; i++) {
        if (data[i] !== PNG_SIG[i]) return data;
    }

    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 8;
    let w = 0;
    let h = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    let kwln = -1;
    const idatChunks: Uint8Array[] = [];
    let idatLen = 0;

    while (pos + 12 <= data.length) {
        const length = view.getUint32(pos);
        const ctype = String.fromCharCode(...data.subarray(pos + 4, pos + 8));
        const dstart = pos + 8;
        const dend = dstart + length;
        if (dend + 4 > data.length) throw new Error(`Truncated PNG chunk: ${ctype}`);

        if (ctype === 'IHDR') {
            if (length !== 13) throw new Error('Invalid PNG header length');
            w = view.getUint32(dstart);
            h = view.getUint32(dstart + 4);
            bitDepth = view.getUint8(dstart + 8);
            colorType = view.getUint8(dstart + 9);
            interlace = view.getUint8(dstart + 12);
        } else if (ctype === 'kwLn' && length === 4) {
            kwln = view.getUint32(dstart);
        } else if (ctype === 'IDAT') {
            const chunk = data.subarray(dstart, dend);
            idatChunks.push(chunk);
            idatLen += chunk.length;
        } else if (ctype === 'IEND') {
            break;
        }
        pos = dend + 4;
    }

    if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(`Unsupported PNG layout: bit_depth=${bitDepth}, interlace=${interlace}`);
    }
    const bppMap: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };
    const bpp = bppMap[colorType];
    if (!bpp) throw new Error(`Unsupported PNG colorType=${colorType}`);

    const idat = new Uint8Array(idatLen);
    let offset = 0;
    for (const c of idatChunks) {
        idat.set(c, offset);
        offset += c.length;
    }

    const filtered = new Uint8Array(inflateSync(idat));
    const stride = w * bpp;
    if (filtered.length < h * (stride + 1)) throw new Error('Truncated PNG scanlines');
    const out = new Uint8Array(h * stride);
    let prev = new Uint8Array(stride);
    let fi = 0;

    for (let y = 0; y < h; y++) {
        const f = filtered[fi++];
        const base = y * stride;
        if (f === 0) {
            out.set(filtered.subarray(fi, fi + stride), base);
        } else if (f === 1) {
            for (let i = 0; i < stride; i++) {
                const left = i >= bpp ? required(out[base + i - bpp]) : 0;
                out[base + i] = (required(filtered[fi + i]) + left) & 0xff;
            }
        } else if (f === 2) {
            for (let i = 0; i < stride; i++) {
                out[base + i] = (required(filtered[fi + i]) + required(prev[i])) & 0xff;
            }
        } else if (f === 3) {
            for (let i = 0; i < stride; i++) {
                const left = i >= bpp ? required(out[base + i - bpp]) : 0;
                out[base + i] = (required(filtered[fi + i]) + ((left + required(prev[i])) >> 1)) & 0xff;
            }
        } else if (f === 4) {
            for (let i = 0; i < stride; i++) {
                const a = i >= bpp ? required(out[base + i - bpp]) : 0;
                const b = required(prev[i]);
                const c = i >= bpp ? required(prev[i - bpp]) : 0;
                const p = a + b - c;
                const pa = Math.abs(p - a);
                const pb = Math.abs(p - b);
                const pc = Math.abs(p - c);
                const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
                out[base + i] = (required(filtered[fi + i]) + pr) & 0xff;
            }
        } else {
            throw new Error(`Bad PNG filter ${f}`);
        }
        fi += stride;
        prev = out.subarray(base, base + stride);
    }

    let payload: Uint8Array;
    if (colorType === 4 || colorType === 6) {
        const keep = colorType === 4 ? 1 : 3;
        const stripped = new Uint8Array(w * h * keep);
        let dst = 0;
        for (let src = 0; src < out.length; src += bpp) {
            for (let k = 0; k < keep; k++) {
                stripped[dst++] = required(out[src + k]);
            }
        }
        payload = stripped;
    } else {
        payload = out;
    }

    if (kwln >= 0 && kwln <= payload.length) {
        payload = payload.subarray(0, kwln);
    }
    if (
        payload.length >= 8 &&
        payload[0] === 0x4b &&
        payload[1] === 0x57 &&
        payload[2] === 0x50 &&
        payload[3] === 0x31
    ) {
        const dlen = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(4);
        if (8 + dlen > payload.length) {
            throw new Error(`KWP1 length ${dlen} exceeds ${payload.length - 8}`);
        }
        return payload.subarray(8, 8 + dlen);
    }
    return payload;
}

async function resolveMediaPlaylist(masterUrl: string, referer: string): Promise<{ text: string; baseUrl: string }> {
    let { bytes, finalUrl } = await fetchBytes(masterUrl, referer);
    let text = new TextDecoder().decode(bytes);
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));
    const lastLine = lines.at(-1);
    if (text.includes('#EXT-X-STREAM-INF') && lastLine) {
        const mediaUrl = new URL(lastLine, finalUrl).toString();
        ({ bytes, finalUrl } = await fetchBytes(mediaUrl, referer));
        text = new TextDecoder().decode(bytes);
    }
    return { text, baseUrl: finalUrl };
}

export function runProxy(port: number, m3u8Url: string, referer: string): void {
    let lastHit = Date.now();
    const watchdog = setInterval(() => {
        if (Date.now() - lastHit > 60_000) {
            clearInterval(watchdog);
            process.exit(0);
        }
    }, 5000);

    Bun.serve({
        hostname: '127.0.0.1',
        port,
        async fetch(req) {
            lastHit = Date.now();
            const parsed = new URL(req.url);

            if (parsed.pathname === '/ping') return new Response('ok', { status: 200 });

            if (parsed.pathname === '/playlist.m3u8') {
                try {
                    const { text, baseUrl } = await resolveMediaPlaylist(m3u8Url, referer);
                    const out = text.split(/\r?\n/).map((line) => {
                        const s = line.trim();
                        if (s && !s.startsWith('#')) {
                            const segAbs = new URL(s, baseUrl).toString();
                            return `http://127.0.0.1:${port}/seg?u=${encodeURIComponent(segAbs)}`;
                        }
                        return line;
                    });
                    return new Response(`${out.join('\n')}\n`, {
                        status: 200,
                        headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
                    });
                } catch (err) {
                    return new Response(err instanceof Error ? err.message : String(err), { status: 502 });
                }
            }

            if (parsed.pathname === '/seg') {
                const segUrl = parsed.searchParams.get('u') || '';
                if (!segUrl) return new Response('missing u', { status: 400 });
                try {
                    const { bytes } = await fetchBytes(segUrl, referer);
                    const clean = decodePixelPng(bytes);
                    return new Response(Buffer.from(clean), {
                        status: 200,
                        headers: { 'Content-Type': 'video/mp2t' },
                    });
                } catch (err) {
                    return new Response(err instanceof Error ? err.message : String(err), { status: 502 });
                }
            }

            return new Response('Not Found', { status: 404 });
        },
    });
}

function getFreePort(): Promise<number> {
    return new Promise((resolvePort, rejectPort) => {
        const srv = createServer();
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            srv.close(() => resolvePort(port));
        });
        srv.on('error', rejectPort);
    });
}

async function startProxy(m3u8Url: string, referer: string): Promise<string | null> {
    const port = await getFreePort();
    const child = spawn(process.execPath, [import.meta.path, '--proxy', String(port), m3u8Url, referer], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
    });
    child.unref();

    const pingUrl = `http://127.0.0.1:${port}/ping`;
    for (let i = 0; i < 40; i++) {
        try {
            const resp = await fetch(pingUrl, { signal: AbortSignal.timeout(500) });
            if (resp.status === 200) return `http://127.0.0.1:${port}/playlist.m3u8`;
        } catch {
            await Bun.sleep(50);
        }
    }
    return null;
}

async function extractM3u8(embedUrl: string, siteOrigin: string): Promise<{ m3u8Url: string; embedOrigin: string }> {
    const { bytes: htmlBytes, finalUrl: finalEmbed } = await fetchBytes(embedUrl, siteOrigin);
    const html = new TextDecoder().decode(htmlBytes);
    const m = OBFUSCATED_RE.exec(html);
    if (!m) throw new Error('Obfuscated player script not found on embed page');

    const arr = required(m[1])
        .split(',')
        .map((x) => Number.parseInt(x, 10));
    const k1 = Number.parseInt(required(m[2]), 10);
    const k2 = Number.parseInt(required(m[3]), 10);
    const decoded = arr.map((x) => String.fromCharCode(((((x ^ k1) - k2 + 256) % 256) + 256) % 256)).join('');

    const cfgMatch = CFG_RE.exec(decoded);
    if (!cfgMatch) throw new Error('Player CFG not found in decoded script');
    const cfg = schema.read(schema.parse(required(cfgMatch[1])), ticketConfig);
    const ticketUrl = cfg.ticketUrl;
    if (!ticketUrl) throw new Error('ticketUrl missing in player CFG');

    const tk = ticketUrl.split('/').pop() || '';
    const { bytes: ticketBytes } = await fetchBytes(ticketUrl);
    if (ticketBytes.length < 2) throw new Error('Empty ticket response');

    const seed = required(ticketBytes[0]);
    let m3u8Url = '';
    for (let i = 1; i < ticketBytes.length; i++) {
        m3u8Url += String.fromCharCode(
            required(ticketBytes[i]) ^ tk.charCodeAt((i - 1) % tk.length) ^ ((seed + i - 1) & 0xff),
        );
    }

    const embedOrigin = `${new URL(finalEmbed).origin}/`;
    return { m3u8Url, embedOrigin };
}

export async function resolveUrl(url: string): Promise<ResolverResult> {
    if (!url) return { success: false, error: 'No URL provided' };

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { success: false, error: `Invalid URL: ${url}` };
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!SUPPORTED_HOSTS.has(host)) return { success: false, error: `Unsupported host: ${host}` };
    if (!parsed.pathname.startsWith('/watch/'))
        return { success: false, error: `Unsupported path: ${parsed.pathname}` };

    const slug = parsed.pathname.slice('/watch/'.length).replace(/^\/+|\/+$/g, '');
    if (!slug) return { success: false, error: 'Missing stream slug after /watch/' };

    const apiHost = host === 'timst.cfd' ? 'timst.top' : host;
    const siteOrigin = `https://${apiHost}/`;

    let data: { item?: { name?: string; streams?: Array<{ url?: string }> } };
    try {
        const { bytes } = await fetchBytes(`https://${apiHost}/api/watch/${slug}`, siteOrigin);
        data = schema.read(schema.parse(new TextDecoder().decode(bytes)), streamTicket);
    } catch (err) {
        return {
            success: false,
            error: `Failed to fetch stream info: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    const item = data.item ?? {};
    const streams = (item.streams ?? []).filter((s): s is { url: string } =>
        Boolean(s && typeof s.url === 'string' && s.url),
    );
    if (streams.length === 0) return { success: false, error: 'No streams available for this event' };

    let lastErr = 'Failed to extract stream URL';
    let m3u8Url: string | null = null;
    let embedOrigin = '';
    for (const s of streams) {
        try {
            ({ m3u8Url, embedOrigin } = await extractM3u8(s.url, siteOrigin));
            break;
        } catch (err) {
            lastErr = err instanceof Error ? err.message : String(err);
        }
    }

    if (!m3u8Url) return { success: false, error: lastErr };

    const proxyUrl = await startProxy(m3u8Url, embedOrigin);
    if (!proxyUrl) return { success: false, error: 'Failed to start local HLS proxy' };

    return { success: true, url: proxyUrl, ...(item.name ? { name: item.name } : {}) };
}

export const deadlineSec = 25;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    if (process.argv[2] === '--proxy' && process.argv[3] !== undefined && process.argv[4] !== undefined) {
        runProxy(Number.parseInt(process.argv[3], 10), process.argv[4], process.argv[5] || '');
    } else if (process.argv[2] === undefined) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
    } else {
        const targetUrl = process.argv[2];
        console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(targetUrl), deadlineSec, 'TimStreams')));
    }
}
