import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_USER_AGENT } from './http.ts';
import type { ResolverHeaders } from './plugin_types.ts';
import { required } from './required.ts';
import * as schema from './schema.ts';

export const STREAM_PROXY_HOST = '127.0.0.1';
export const STREAM_PROXY_PORT = 29482;
export const STREAM_PROXY_TOKEN_PARAM = 'token';

const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 64;
const MAX_REDIRECTS = 6;
const CHUNK_RETRY_LIMIT = 2;

export interface StreamProxyConfig {
    concurrency: number;
    chunkBytes: number;
    maxBufferBytes: number;
}

export function loadStreamProxyConfig(): StreamProxyConfig {
    const { STREAM_PROXY_CONCURRENCY, STREAM_PROXY_CHUNK_MB, STREAM_PROXY_MAX_BUFFER_MB } = process.env;

    const concRaw = Number.parseInt(STREAM_PROXY_CONCURRENCY || '4', 10);
    const chunkMbRaw = Number.parseFloat(STREAM_PROXY_CHUNK_MB || '2');
    const maxBufMbRaw = Number.parseFloat(STREAM_PROXY_MAX_BUFFER_MB || '32');

    const concurrency = Number.isFinite(concRaw) ? Math.min(Math.max(concRaw, 1), 16) : 4;
    const chunkMb = Number.isFinite(chunkMbRaw) ? Math.min(Math.max(chunkMbRaw, 0.25), 16) : 2;
    const maxBufMb = Number.isFinite(maxBufMbRaw) ? Math.min(Math.max(maxBufMbRaw, 4), 256) : 32;

    return {
        concurrency,
        chunkBytes: Math.round(chunkMb * 1024 * 1024),
        maxBufferBytes: Math.round(maxBufMb * 1024 * 1024),
    };
}

function tokenPath(): string {
    const { APPDATA } = process.env;

    const appData = APPDATA;
    return appData ? join(appData, 'mpv', 'stream_proxy.token') : join(tmpdir(), 'stream_proxy.token');
}

export function loadOrCreateStreamProxyToken(): string {
    const p = tokenPath();
    try {
        const existing = readFileSync(p, 'utf8').trim();
        if (existing) return existing;
    } catch {}
    const token = randomBytes(16).toString('hex');
    try {
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch {}
    return token;
}

function tokenMatches(supplied: string, expected: string): boolean {
    if (!supplied || !expected) return false;
    const a = Buffer.from(supplied, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
}

export function isDisallowedHost(hostname: string, allowLoopback = false): boolean {
    if (allowLoopback) return false;
    const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0' || h.endsWith('.localhost');
}

interface ProbeMeta {
    resolvedUrl: string;
    totalSize: number;
    acceptRanges: boolean;
    contentType: string;
}

interface CachedSegment {
    data: Uint8Array;
    contentType: string;
}

interface StreamSession {
    id: string;
    url: string;
    headers: ResolverHeaders;
    mode: 'range' | 'hls';
    createdAt: number;
    meta?: ProbeMeta;
    probePromise?: Promise<ProbeMeta>;
    preloadHead?: Uint8Array;
    preloadPromise?: Promise<void>;
    hlsSegUrls: string[];
    hlsCache: Map<number, CachedSegment>;
    hlsInFlight: Map<number, Promise<CachedSegment | null>>;
    hlsCacheBytes: number;
}

function buildUpstreamHeaders(base: Record<string, string>, range?: string): Record<string, string> {
    const out: ResolverHeaders = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: '*/*',
    };
    for (const [k, v] of Object.entries(base)) {
        if (!v) continue;
        const lower = k.toLowerCase();
        if (lower === 'host' || lower === 'range' || lower === 'connection' || lower === 'content-length') continue;
        out[k] = v;
    }
    if (range) out.Range = range;
    return out;
}

async function fetchFollowingRedirects(
    url: string,
    headers: ResolverHeaders,
    signal: AbortSignal,
    allowLoopback: boolean,
): Promise<{ resp: Response; finalUrl: string }> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const parsed = new URL(current);
        if (
            (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
            isDisallowedHost(parsed.hostname, allowLoopback)
        ) {
            throw new Error(`disallowed upstream: ${parsed.hostname}`);
        }
        const resp = await fetch(current, {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal,
        });
        const loc = resp.headers.get('location');
        if (loc && resp.status >= 300 && resp.status < 400) {
            await resp.body?.cancel().catch(() => {});
            current = new URL(loc, current).toString();
            continue;
        }
        return { resp, finalUrl: current };
    }
    throw new Error('too many redirects');
}

function parseContentRangeTotal(header: string | null): number {
    if (!header) return -1;
    const m = /bytes\s+\d+-\d+\/(\d+)/i.exec(header);
    return m ? Number.parseInt(required(m[1]), 10) : -1;
}

function parseRequestRange(
    rangeHeader: string | null,
    totalSize: number,
): { start: number; end: number; isPartial: boolean } {
    if (!rangeHeader) {
        return { start: 0, end: totalSize - 1, isPartial: false };
    }
    const m = /bytes=(\d*)-(\d*)/i.exec(rangeHeader);
    if (!m) {
        return { start: 0, end: totalSize - 1, isPartial: false };
    }
    const startStr = m[1] ?? '';
    const endStr = m[2] ?? '';
    let start = 0;
    let end = totalSize - 1;
    if (startStr === '' && endStr !== '') {
        const suffix = Number.parseInt(endStr, 10);
        start = Math.max(0, totalSize - suffix);
    } else {
        start = Number.parseInt(startStr, 10) || 0;
        if (endStr !== '') {
            end = Math.min(totalSize - 1, Number.parseInt(endStr, 10));
        }
    }
    if (start > end || start >= totalSize) {
        return { start: totalSize, end: totalSize - 1, isPartial: true };
    }
    return { start, end, isPartial: true };
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    return new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(t);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

export interface StreamProxyHandle {
    port: number;
    token: string;
    stop: () => void;
    hostConcurrencyMap: Map<string, number>;
}

export function startStreamProxyServer(opts?: {
    port?: number;
    token?: string;
    config?: StreamProxyConfig;
    idleTimeoutMs?: number;
    allowLoopback?: boolean;
}): StreamProxyHandle {
    const config = opts?.config ?? loadStreamProxyConfig();
    const token = opts?.token ?? loadOrCreateStreamProxyToken();
    const allowLoopback = opts?.allowLoopback ?? false;
    const idleTimeoutMs = opts?.idleTimeoutMs ?? IDLE_TIMEOUT_MS;

    const sessions = new Map<string, StreamSession>();
    const hostConcurrency = new Map<string, number>();
    let lastActive = Date.now();

    function getHostConcurrency(url: string): number {
        try {
            const host = new URL(url).hostname.toLowerCase();
            return hostConcurrency.get(host) ?? config.concurrency;
        } catch {
            return 1;
        }
    }

    function stepDownHost(url: string): void {
        try {
            const host = new URL(url).hostname.toLowerCase();
            hostConcurrency.set(host, 1);
        } catch {}
    }

    async function probeSession(session: StreamSession): Promise<ProbeMeta> {
        if (session.meta) return session.meta;
        if (session.probePromise !== undefined) return session.probePromise;

        session.probePromise = (async () => {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 15_000);
            try {
                const headers = buildUpstreamHeaders(session.headers, 'bytes=0-0');
                const { resp, finalUrl } = await fetchFollowingRedirects(
                    session.url,
                    headers,
                    ac.signal,
                    allowLoopback,
                );
                const contentType = resp.headers.get('content-type') || 'application/octet-stream';
                let totalSize = parseContentRangeTotal(resp.headers.get('content-range'));
                let acceptRanges = resp.status === 206 && totalSize > 0;

                if (!acceptRanges && resp.status === 200) {
                    const cl = Number.parseInt(resp.headers.get('content-length') || '-1', 10);
                    if (cl > 0) totalSize = cl;
                    const ar = (resp.headers.get('accept-ranges') || '').toLowerCase();
                    acceptRanges = ar === 'bytes' && totalSize > 0;
                }

                await resp.body?.cancel().catch(() => {});
                const meta: ProbeMeta = { resolvedUrl: finalUrl, totalSize, acceptRanges, contentType };
                session.meta = meta;
                return meta;
            } finally {
                clearTimeout(timer);
                delete session.probePromise;
            }
        })();

        return session.probePromise;
    }

    async function fetchChunkBuffer(
        url: string,
        headers: ResolverHeaders,
        start: number,
        end: number,
        signal: AbortSignal,
    ): Promise<Uint8Array> {
        let lastErr: unknown;
        for (let attempt = 0; attempt <= CHUNK_RETRY_LIMIT; attempt++) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            try {
                const reqHeaders = buildUpstreamHeaders(headers, `bytes=${start}-${end}`);
                const { resp } = await fetchFollowingRedirects(url, reqHeaders, signal, allowLoopback);
                if (resp.status === 429 || resp.status === 503) {
                    stepDownHost(url);
                    await resp.body?.cancel().catch(() => {});
                    await sleepAbortable(300 * (attempt + 1), signal);
                    continue;
                }
                if (resp.status !== 206 && resp.status !== 200) {
                    await resp.body?.cancel().catch(() => {});
                    throw new Error(`upstream HTTP ${resp.status}`);
                }
                const buf = new Uint8Array(await resp.arrayBuffer());
                if (resp.status === 200 && buf.byteLength > end - start + 1) {
                    return buf.subarray(start, end + 1);
                }
                return buf;
            } catch (err) {
                if (signal.aborted) throw err;
                lastErr = err;
                if (attempt < CHUNK_RETRY_LIMIT) {
                    await sleepAbortable(200 * (attempt + 1), signal);
                }
            }
        }
        throw lastErr instanceof Error ? lastErr : new Error('chunk fetch failed');
    }

    async function handleDirectStream(req: Request, session: StreamSession): Promise<Response> {
        let meta: ProbeMeta;
        try {
            meta = await probeSession(session);
        } catch (err) {
            return new Response(`probe failed: ${err instanceof Error ? err.message : String(err)}`, { status: 502 });
        }

        if (req.method === 'HEAD') {
            const h = new Headers({ 'Content-Type': meta.contentType });
            if (meta.totalSize > 0) h.set('Content-Length', String(meta.totalSize));
            if (meta.acceptRanges) h.set('Accept-Ranges', 'bytes');
            return new Response(null, { status: 200, headers: h });
        }

        const rangeHeader = req.headers.get('range');
        const effConc = getHostConcurrency(meta.resolvedUrl);

        if (!meta.acceptRanges || meta.totalSize <= 0) {
            const ac = new AbortController();
            req.signal.addEventListener('abort', () => ac.abort(), { once: true });
            const { resp } = await fetchFollowingRedirects(
                meta.resolvedUrl,
                buildUpstreamHeaders(session.headers, rangeHeader || undefined),
                ac.signal,
                allowLoopback,
            );
            const h = new Headers();
            for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
                const v = resp.headers.get(key);
                if (v) h.set(key, v);
            }
            return new Response(resp.body, { status: resp.status, headers: h });
        }

        const { start, end, isPartial } = parseRequestRange(rangeHeader, meta.totalSize);
        if (start >= meta.totalSize || start > end) {
            return new Response('Range Not Satisfiable', {
                status: 416,
                headers: { 'Content-Range': `bytes */${meta.totalSize}` },
            });
        }

        const totalRequested = end - start + 1;

        if (session.preloadPromise && !session.preloadHead && start === 0) {
            await session.preloadPromise;
        }
        if (session.preloadHead && start < session.preloadHead.byteLength) {
            const head = session.preloadHead;
            const h = new Headers({
                'Content-Type': meta.contentType,
                'Content-Length': String(totalRequested),
                'Accept-Ranges': 'bytes',
            });
            if (isPartial) h.set('Content-Range', `bytes ${start}-${end}/${meta.totalSize}`);

            if (end < head.byteLength) {
                return new Response(Buffer.from(head.subarray(start, end + 1)), {
                    status: isPartial ? 206 : 200,
                    headers: h,
                });
            }

            const headSlice = head.subarray(start);
            const restStart = head.byteLength;
            const ac = new AbortController();
            req.signal.addEventListener('abort', () => ac.abort(), { once: true });

            const body = new ReadableStream<Uint8Array>({
                async start(controller) {
                    try {
                        controller.enqueue(headSlice);
                        lastActive = Date.now();
                        const { resp } = await fetchFollowingRedirects(
                            meta.resolvedUrl,
                            buildUpstreamHeaders(session.headers, `bytes=${restStart}-${end}`),
                            ac.signal,
                            allowLoopback,
                        );
                        if (!resp.body || (resp.status !== 206 && resp.status !== 200)) {
                            throw new Error(`preload tail upstream HTTP ${resp.status}`);
                        }
                        const reader = resp.body.getReader();
                        while (!ac.signal.aborted) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            if (value && value.byteLength > 0) {
                                controller.enqueue(value);
                                lastActive = Date.now();
                            }
                        }
                        reader.releaseLock();
                        if (!ac.signal.aborted) controller.close();
                    } catch (err) {
                        if (!ac.signal.aborted) controller.error(err);
                    }
                },
                cancel() {
                    ac.abort();
                },
            });

            return new Response(body, { status: isPartial ? 206 : 200, headers: h });
        }

        if (effConc <= 1 || totalRequested <= config.chunkBytes) {
            const ac = new AbortController();
            req.signal.addEventListener('abort', () => ac.abort(), { once: true });
            const { resp } = await fetchFollowingRedirects(
                meta.resolvedUrl,
                buildUpstreamHeaders(session.headers, `bytes=${start}-${end}`),
                ac.signal,
                allowLoopback,
            );
            const h = new Headers({
                'Content-Type': meta.contentType,
                'Content-Length': String(totalRequested),
                'Accept-Ranges': 'bytes',
            });
            if (isPartial) h.set('Content-Range', `bytes ${start}-${end}/${meta.totalSize}`);
            return new Response(resp.body, { status: isPartial ? 206 : 200, headers: h });
        }

        const chunkSize = config.chunkBytes;
        const totalChunks = Math.ceil(totalRequested / chunkSize);
        const maxWindow = Math.max(effConc, Math.floor(config.maxBufferBytes / chunkSize));

        const streamAbort = new AbortController();
        const onClientAbort = () => streamAbort.abort();
        req.signal.addEventListener('abort', onClientAbort, { once: true });

        const completed = new Map<number, Uint8Array>();
        let nextToSchedule = 0;
        let nextToEmit = 0;
        let inFlight = 0;
        let streamClosed = false;
        let firstChunkDone = false;
        let waitingForNext: (() => void) | null = null;
        let fatalError: unknown = null;

        const wakeEmitter = () => {
            if (waitingForNext) {
                const fn = waitingForNext;
                waitingForNext = null;
                fn();
            }
        };

        const scheduleMore = () => {
            if (streamClosed || streamAbort.signal.aborted || fatalError) return;
            const liveConc = getHostConcurrency(meta.resolvedUrl);
            while (inFlight < liveConc && nextToSchedule < totalChunks && nextToSchedule - nextToEmit < maxWindow) {
                const idx = nextToSchedule++;
                if (idx === 0) continue;
                const cStart = start + idx * chunkSize;
                const cEnd = Math.min(end, cStart + chunkSize - 1);
                inFlight++;
                fetchChunkBuffer(meta.resolvedUrl, session.headers, cStart, cEnd, streamAbort.signal)
                    .then((buf) => {
                        inFlight--;
                        if (streamClosed || streamAbort.signal.aborted) return;
                        completed.set(idx, buf);
                        wakeEmitter();
                        scheduleMore();
                    })
                    .catch((err) => {
                        inFlight--;
                        if (streamClosed || streamAbort.signal.aborted) return;
                        fatalError = err;
                        wakeEmitter();
                    });
            }
        };

        const body = new ReadableStream<Uint8Array>({
            async start(controller) {
                nextToSchedule = 1;
                scheduleMore();

                const c0End = Math.min(end, start + chunkSize - 1);
                try {
                    const { resp } = await fetchFollowingRedirects(
                        meta.resolvedUrl,
                        buildUpstreamHeaders(session.headers, `bytes=${start}-${c0End}`),
                        streamAbort.signal,
                        allowLoopback,
                    );
                    if (resp.status === 429 || resp.status === 503) {
                        stepDownHost(meta.resolvedUrl);
                    }
                    if (!resp.body || (resp.status !== 206 && resp.status !== 200)) {
                        throw new Error(`chunk 0 upstream HTTP ${resp.status}`);
                    }
                    const reader = resp.body.getReader();
                    let emitted0 = 0;
                    const expected0 = c0End - start + 1;
                    while (!streamClosed && !streamAbort.signal.aborted) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        if (value && value.byteLength > 0) {
                            const remaining = expected0 - emitted0;
                            if (remaining <= 0) break;
                            const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
                            controller.enqueue(slice);
                            emitted0 += slice.byteLength;
                            lastActive = Date.now();
                        }
                    }
                    reader.releaseLock();
                    nextToEmit = 1;
                    firstChunkDone = true;
                    scheduleMore();
                } catch (err) {
                    if (!streamClosed && !streamAbort.signal.aborted) {
                        streamClosed = true;
                        streamAbort.abort();
                        controller.error(err);
                    }
                    return;
                }

                while (!streamClosed && !streamAbort.signal.aborted && nextToEmit < totalChunks) {
                    if (fatalError) {
                        streamClosed = true;
                        streamAbort.abort();
                        controller.error(fatalError);
                        return;
                    }
                    const buf = completed.get(nextToEmit);
                    if (buf) {
                        completed.delete(nextToEmit);
                        nextToEmit++;
                        lastActive = Date.now();
                        controller.enqueue(buf);
                        scheduleMore();
                    } else {
                        await new Promise<void>((resolve) => {
                            waitingForNext = resolve;
                        });
                    }
                }

                if (!streamClosed && !streamAbort.signal.aborted && firstChunkDone) {
                    streamClosed = true;
                    controller.close();
                }
            },
            cancel() {
                streamClosed = true;
                completed.clear();
                streamAbort.abort();
                wakeEmitter();
                req.signal.removeEventListener('abort', onClientAbort);
            },
        });

        const respHeaders = new Headers({
            'Content-Type': meta.contentType,
            'Content-Length': String(totalRequested),
            'Accept-Ranges': 'bytes',
        });
        if (isPartial) {
            respHeaders.set('Content-Range', `bytes ${start}-${end}/${meta.totalSize}`);
        }
        return new Response(body, { status: isPartial ? 206 : 200, headers: respHeaders });
    }

    function evictHlsCache(session: StreamSession): void {
        while (session.hlsCacheBytes > config.maxBufferBytes && session.hlsCache.size > 1) {
            const oldestKey = session.hlsCache.keys().next().value;
            if (oldestKey === undefined) break;
            const entry = session.hlsCache.get(oldestKey);
            session.hlsCache.delete(oldestKey);
            if (entry) session.hlsCacheBytes -= entry.data.byteLength;
        }
    }

    function fetchHlsSegment(session: StreamSession, idx: number): Promise<CachedSegment | null> {
        const cached = session.hlsCache.get(idx);
        if (cached) return Promise.resolve(cached);
        const existing = session.hlsInFlight.get(idx);
        if (existing !== undefined) return existing;
        const segUrl = session.hlsSegUrls[idx];
        if (!segUrl) return Promise.resolve(null);

        const p = (async (): Promise<CachedSegment | null> => {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 20_000);
            try {
                const { resp } = await fetchFollowingRedirects(
                    segUrl,
                    buildUpstreamHeaders(session.headers),
                    ac.signal,
                    allowLoopback,
                );
                if (resp.status === 429 || resp.status === 503) {
                    stepDownHost(segUrl);
                    await resp.body?.cancel().catch(() => {});
                    return null;
                }
                if (!resp.ok) {
                    await resp.body?.cancel().catch(() => {});
                    return null;
                }
                const data = new Uint8Array(await resp.arrayBuffer());
                const contentType = resp.headers.get('content-type') || 'video/mp2t';
                const entry: CachedSegment = { data, contentType };
                session.hlsCache.set(idx, entry);
                session.hlsCacheBytes += data.byteLength;
                evictHlsCache(session);
                return entry;
            } catch {
                return null;
            } finally {
                clearTimeout(timer);
                session.hlsInFlight.delete(idx);
            }
        })();

        session.hlsInFlight.set(idx, p);
        return p;
    }

    function prefetchHlsAhead(session: StreamSession, fromIdx: number): void {
        const conc = getHostConcurrency(session.hlsSegUrls[fromIdx] || session.url);
        for (let i = fromIdx; i < Math.min(session.hlsSegUrls.length, fromIdx + conc); i++) {
            if (!session.hlsCache.has(i) && !session.hlsInFlight.has(i)) {
                void fetchHlsSegment(session, i);
            }
        }
    }

    async function handleHlsPlaylist(session: StreamSession, playlistUrl: string): Promise<Response> {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 15_000);
        try {
            const { resp, finalUrl } = await fetchFollowingRedirects(
                playlistUrl,
                buildUpstreamHeaders(session.headers),
                ac.signal,
                allowLoopback,
            );
            if (!resp.ok) return new Response(`HLS upstream HTTP ${resp.status}`, { status: resp.status });
            const text = await resp.text();
            const isMaster = text.includes('#EXT-X-STREAM-INF');
            const outLines: string[] = [];

            if (!isMaster) {
                session.hlsSegUrls = [];
            }

            const basePrefix = `http://${STREAM_PROXY_HOST}:${boundPort}/hls/${session.id}`;
            const tokQ = `${STREAM_PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;

            for (const rawLine of text.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line) {
                    outLines.push('');
                    continue;
                }
                if (line.startsWith('#')) {
                    const rewritten = line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
                        const abs = new URL(uri, finalUrl).toString();
                        const route = /\.m3u8(\?|$)/i.test(abs) ? 'sub' : 'raw';
                        return `URI="${basePrefix}/${route}?u=${encodeURIComponent(abs)}&${tokQ}"`;
                    });
                    outLines.push(rewritten);
                    continue;
                }
                const abs = new URL(line, finalUrl).toString();
                if (isMaster) {
                    outLines.push(`${basePrefix}/sub?u=${encodeURIComponent(abs)}&${tokQ}`);
                } else {
                    const idx = session.hlsSegUrls.length;
                    session.hlsSegUrls.push(abs);
                    outLines.push(`${basePrefix}/seg/${idx}?${tokQ}`);
                }
            }

            if (!isMaster && session.hlsSegUrls.length > 0) {
                prefetchHlsAhead(session, 0);
            }

            return new Response(outLines.join('\n'), {
                status: 200,
                headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
            });
        } finally {
            clearTimeout(timer);
        }
    }

    let boundPort = opts?.port ?? STREAM_PROXY_PORT;
    let idleTimer: ReturnType<typeof setInterval> | null = null;

    const server = Bun.serve({
        hostname: STREAM_PROXY_HOST,
        port: boundPort,
        idleTimeout: 120,
        async fetch(req): Promise<Response> {
            lastActive = Date.now();
            const parsed = new URL(req.url);
            const suppliedToken = parsed.searchParams.get(STREAM_PROXY_TOKEN_PARAM) || '';

            if (!tokenMatches(suppliedToken, token)) {
                return new Response('forbidden', { status: 403 });
            }

            if (parsed.pathname === '/ping') {
                return new Response('pong', { status: 200, headers: { 'Content-Type': 'text/plain' } });
            }

            if (parsed.pathname === '/register' && req.method === 'POST') {
                let body: {
                    url?: string;
                    headers?: ResolverHeaders;
                    mode?: 'auto' | 'range' | 'hls';
                    preloadBytes?: number;
                };
                try {
                    body = schema.read(
                        await schema.response(req),
                        schema.object({
                            url: schema.optional(schema.text),
                            headers: schema.optional(schema.dictionary(schema.text)),
                            mode: schema.optional(schema.picklist(['auto', 'range', 'hls'])),
                            preloadBytes: schema.optional(schema.number),
                        }),
                    );
                } catch {
                    return new Response('invalid json', { status: 400 });
                }
                const targetUrl = (body.url || '').trim();
                let u: URL;
                try {
                    u = new URL(targetUrl);
                } catch {
                    return new Response('invalid url', { status: 400 });
                }
                if (
                    (u.protocol !== 'http:' && u.protocol !== 'https:') ||
                    isDisallowedHost(u.hostname, allowLoopback)
                ) {
                    return new Response('disallowed upstream host', { status: 403 });
                }

                const isHls = body.mode === 'hls' || (body.mode !== 'range' && /\.m3u8(\b|$)/i.test(u.pathname));
                const id = randomBytes(6).toString('hex');
                if (sessions.size >= MAX_SESSIONS) {
                    const oldest = sessions.keys().next().value;
                    if (oldest) sessions.delete(oldest);
                }
                const session: StreamSession = {
                    id,
                    url: targetUrl,
                    headers: body.headers || {},
                    mode: isHls ? 'hls' : 'range',
                    createdAt: Date.now(),
                    hlsSegUrls: [],
                    hlsCache: new Map(),
                    hlsInFlight: new Map(),
                    hlsCacheBytes: 0,
                };
                sessions.set(id, session);

                const preloadBytes =
                    typeof body.preloadBytes === 'number' && Number.isFinite(body.preloadBytes) && body.preloadBytes > 0
                        ? Math.min(Math.round(body.preloadBytes), 32 * 1024 * 1024)
                        : 0;
                if (preloadBytes > 0) {
                    if (isHls) {
                        void handleHlsPlaylist(session, session.url).catch(() => {});
                    } else {
                        session.preloadPromise = (async () => {
                            try {
                                const meta = await probeSession(session);
                                if (!meta.acceptRanges || meta.totalSize <= 0) return;
                                const endByte = Math.min(preloadBytes, meta.totalSize) - 1;
                                if (endByte < 0) return;
                                const ac = new AbortController();
                                const t = setTimeout(() => ac.abort(), 20_000);
                                try {
                                    const buf = await fetchChunkBuffer(
                                        meta.resolvedUrl,
                                        session.headers,
                                        0,
                                        endByte,
                                        ac.signal,
                                    );
                                    if (buf.byteLength > 0) {
                                        session.preloadHead = buf;
                                    }
                                } finally {
                                    clearTimeout(t);
                                }
                            } catch {
                            } finally {
                                delete session.preloadPromise;
                            }
                        })();
                    }
                }

                const tokQ = `${STREAM_PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;
                const proxyUrl = isHls
                    ? `http://${STREAM_PROXY_HOST}:${boundPort}/hls/${id}/index.m3u8?${tokQ}`
                    : `http://${STREAM_PROXY_HOST}:${boundPort}/s/${id}?${tokQ}`;

                return Response.json({ success: true, id, mode: session.mode, url: proxyUrl });
            }

            const directMatch = /^\/s\/([a-f0-9]+)$/.exec(parsed.pathname);
            if (directMatch && (req.method === 'GET' || req.method === 'HEAD')) {
                const session = sessions.get(required(directMatch[1]));
                if (!session) return new Response('session not found', { status: 404 });
                return handleDirectStream(req, session);
            }

            const hlsMatch = /^\/hls\/([a-f0-9]+)\/(index\.m3u8|sub|raw|seg\/(\d+))$/.exec(parsed.pathname);
            if (hlsMatch && req.method === 'GET') {
                const session = sessions.get(required(hlsMatch[1]));
                if (!session) return new Response('session not found', { status: 404 });
                const sub = hlsMatch[2];
                if (sub === 'index.m3u8') {
                    return handleHlsPlaylist(session, session.url);
                }
                if (sub === 'sub') {
                    const u = parsed.searchParams.get('u');
                    if (!u) return new Response('missing u', { status: 400 });
                    return handleHlsPlaylist(session, u);
                }
                if (sub === 'raw') {
                    const u = parsed.searchParams.get('u');
                    if (!u) return new Response('missing u', { status: 400 });
                    const ac = new AbortController();
                    req.signal.addEventListener('abort', () => ac.abort(), { once: true });
                    const { resp } = await fetchFollowingRedirects(
                        u,
                        buildUpstreamHeaders(session.headers),
                        ac.signal,
                        allowLoopback,
                    );
                    return new Response(resp.body, {
                        status: resp.status,
                        headers: { 'Content-Type': resp.headers.get('content-type') || 'application/octet-stream' },
                    });
                }
                const segIdx = Number.parseInt(required(hlsMatch[3]), 10);
                prefetchHlsAhead(session, segIdx + 1);
                const seg = await fetchHlsSegment(session, segIdx);
                if (!seg) return new Response('segment fetch failed', { status: 502 });
                return new Response(Buffer.from(seg.data), {
                    status: 200,
                    headers: {
                        'Content-Type': seg.contentType,
                        'Content-Length': String(seg.data.byteLength),
                    },
                });
            }

            return new Response('Not Found', { status: 404 });
        },
    });

    boundPort = server.port ?? boundPort;
    if (idleTimeoutMs > 0) {
        idleTimer = setInterval(() => {
            if (Date.now() - lastActive > idleTimeoutMs) {
                if (idleTimer) clearInterval(idleTimer);
                server.stop(true);
                process.exit(0);
            }
        }, 60_000);
    }

    return {
        port: boundPort,
        token,
        hostConcurrencyMap: hostConcurrency,
        stop: () => {
            if (idleTimer) clearInterval(idleTimer);
            server.stop(true);
        },
    };
}

export function runStreamProxyDaemon(): void {
    try {
        startStreamProxyServer();
    } catch {
        process.exit(0);
    }
}

async function pingProxy(token: string, attempts: number, delayMs: number): Promise<boolean> {
    const pingUrl = `http://${STREAM_PROXY_HOST}:${STREAM_PROXY_PORT}/ping?${STREAM_PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;
    for (let i = 0; i < attempts; i++) {
        try {
            const resp = await fetch(pingUrl, { signal: AbortSignal.timeout(300) });
            if (resp.ok && (await resp.text()) === 'pong') return true;
        } catch {}
        if (delayMs > 0) await Bun.sleep(delayMs);
    }
    return false;
}

export async function ensureStreamProxyAndRegister(
    resolverMainPath: string,
    targetUrl: string,
    headers: ResolverHeaders,
    preloadBytes?: number,
): Promise<{ success: boolean; url?: string; mode?: string; error?: string }> {
    const token = loadOrCreateStreamProxyToken();
    let ready = await pingProxy(token, 1, 0);
    if (!ready) {
        const child = spawn(process.execPath, [resolverMainPath, '--stream-proxy'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
        });
        child.unref();
        ready = await pingProxy(token, 40, 50);
    }
    if (!ready) {
        return { success: false, error: 'stream proxy daemon failed to start' };
    }

    const regUrl = `http://${STREAM_PROXY_HOST}:${STREAM_PROXY_PORT}/register?${STREAM_PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;
    try {
        const payload: { url: string; headers: ResolverHeaders; preloadBytes?: number } = {
            url: targetUrl,
            headers,
        };
        if (preloadBytes && preloadBytes > 0) payload.preloadBytes = preloadBytes;
        const resp = await fetch(regUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(3000),
        });
        if (!resp.ok) {
            return { success: false, error: `register HTTP ${resp.status}` };
        }
        return schema.read(
            await schema.response(resp),
            schema.object({
                success: schema.boolean,
                url: schema.optional(schema.text),
                mode: schema.optional(schema.text),
            }),
        );
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
}
