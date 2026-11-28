/**
 * Single-connection upstream serializer proxy for Cyberfile storage nodes.
 *
 * Replaces helpers/proxy/main.go (cyberfile-proxy.exe).
 * Cyberfile storage nodes allow 1 connection per IP while FFmpeg opens a new range
 * connection before closing the old one on seek. This server aborts any active
 * upstream fetch via AbortController before dialling the next, retries HTTP 429s
 * with backoff, and enforces loopback bind + per-install token + upstream allowlist
 * (including across redirects).
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_USER_AGENT } from './http.ts';

export const PROXY_HOST = '127.0.0.1';
export const PROXY_PORT = 29481;
export const PROXY_TOKEN_PARAM = 'token';

const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const ALLOWED_SUFFIXES = ['cyberfile.me', 'cyberfile.su'];
const FORWARDED_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
const MAX_ATTEMPTS = 6;
const MAX_REDIRECTS = 5;

function tokenPath(): string {
    const appData = process.env.APPDATA;
    return appData ? join(appData, 'mpv', 'cyberfile_proxy.token') : join(tmpdir(), 'cyberfile_proxy.token');
}

export function loadOrCreateProxyToken(): string {
    const p = tokenPath();
    try {
        const existing = readFileSync(p, 'utf8').trim();
        if (existing) return existing;
    } catch {
        // mint below
    }
    const token = randomBytes(16).toString('hex');
    try {
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch {
        // ignore write errors
    }
    return token;
}

export function isAllowedUpstream(hostname: string): boolean {
    const host = (hostname || '').toLowerCase().replace(/\.+$/, '');
    return ALLOWED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

function tokenMatches(supplied: string, expected: string): boolean {
    if (!supplied || !expected) return false;
    const a = Buffer.from(supplied, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
}

function backoffMs(attempt: number): number {
    return attempt === 0 ? 35 : attempt * 250;
}

async function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    await new Promise<void>((resolve, reject) => {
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

async function fetchUpstreamOnce(
    targetUrl: string,
    rangeHeader: string | null,
    signal: AbortSignal,
): Promise<Response> {
    let currentUrl = targetUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const parsed = new URL(currentUrl);
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !isAllowedUpstream(parsed.hostname)) {
            throw new Error(`redirect target not allowed: ${parsed.hostname}`);
        }
        const headers: Record<string, string> = {
            'User-Agent': DEFAULT_USER_AGENT,
            Referer: 'https://cyberfile.me/',
            Accept: '*/*',
            Connection: 'close',
        };
        if (rangeHeader) headers.Range = rangeHeader;

        const resp = await fetch(currentUrl, {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal,
        });

        const loc = resp.headers.get('location');
        if (loc && resp.status >= 300 && resp.status < 400) {
            await resp.body?.cancel().catch(() => {});
            currentUrl = new URL(loc, currentUrl).toString();
            continue;
        }
        return resp;
    }
    throw new Error('too many redirects');
}

export function runCyberfileProxyDaemon(): void {
    const token = loadOrCreateProxyToken();
    let lastActive = Date.now();
    let activeGen = 0;
    let activeController: AbortController | null = null;

    function supersede(controller: AbortController): number {
        const prev = activeController;
        activeGen += 1;
        const myGen = activeGen;
        activeController = controller;
        if (prev) prev.abort();
        return myGen;
    }

    function release(myGen: number, controller: AbortController): void {
        if (activeGen === myGen && activeController === controller) {
            activeController = null;
        }
        if (!controller.signal.aborted) controller.abort();
    }

    const idleTimer = setInterval(() => {
        if (Date.now() - lastActive > IDLE_TIMEOUT_MS) {
            clearInterval(idleTimer);
            process.exit(0);
        }
    }, 60_000);

    try {
        Bun.serve({
            hostname: PROXY_HOST,
            port: PROXY_PORT,
            idleTimeout: 120,
            async fetch(req) {
                lastActive = Date.now();
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    return new Response('method not allowed', { status: 405 });
                }

                const parsed = new URL(req.url);
                const suppliedToken = parsed.searchParams.get(PROXY_TOKEN_PARAM) || '';

                if (parsed.pathname === '/ping') {
                    if (!tokenMatches(suppliedToken, token)) {
                        return new Response('bad or missing proxy token', { status: 403 });
                    }
                    return new Response('pong', { status: 200, headers: { 'Content-Type': 'text/plain' } });
                }

                if (parsed.pathname !== '/stream') {
                    return new Response('Not Found', { status: 404 });
                }

                if (!tokenMatches(suppliedToken, token)) {
                    return new Response('bad or missing proxy token', { status: 403 });
                }

                const rawTarget = parsed.searchParams.get('url') || '';
                if (!rawTarget) return new Response('missing url', { status: 400 });

                let target: URL;
                try {
                    target = new URL(rawTarget);
                } catch {
                    return new Response('upstream host not allowed', { status: 403 });
                }
                if (
                    (target.protocol !== 'https:' && target.protocol !== 'http:') ||
                    !isAllowedUpstream(target.hostname)
                ) {
                    return new Response('upstream host not allowed', { status: 403 });
                }

                const controller = new AbortController();
                const onClientAbort = () => controller.abort();
                req.signal.addEventListener('abort', onClientAbort, { once: true });

                const myGen = supersede(controller);
                const rangeHeader = req.headers.get('range');

                let upstreamResp: Response | null = null;
                for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                    try {
                        await sleepAbortable(backoffMs(attempt), controller.signal);
                    } catch {
                        req.signal.removeEventListener('abort', onClientAbort);
                        release(myGen, controller);
                        return new Response('aborted', { status: 499 });
                    }

                    try {
                        const resp = await fetchUpstreamOnce(target.toString(), rangeHeader, controller.signal);
                        if (resp.status === 429) {
                            await resp.body?.cancel().catch(() => {});
                            continue;
                        }
                        upstreamResp = resp;
                        break;
                    } catch {
                        if (controller.signal.aborted) {
                            req.signal.removeEventListener('abort', onClientAbort);
                            release(myGen, controller);
                            return new Response('aborted', { status: 499 });
                        }
                    }
                }

                if (!upstreamResp) {
                    req.signal.removeEventListener('abort', onClientAbort);
                    release(myGen, controller);
                    return new Response('upstream unavailable', { status: 502 });
                }

                const outHeaders = new Headers();
                for (const key of FORWARDED_HEADERS) {
                    const val = upstreamResp.headers.get(key);
                    if (val) outHeaders.set(key, val);
                }
                outHeaders.set('Connection', 'close');

                const upstreamBody = upstreamResp.body;
                if (!upstreamBody) {
                    req.signal.removeEventListener('abort', onClientAbort);
                    release(myGen, controller);
                    return new Response(null, { status: upstreamResp.status, headers: outHeaders });
                }

                const reader = upstreamBody.getReader();
                const stream = new ReadableStream<Uint8Array>({
                    async pull(streamController) {
                        if (controller.signal.aborted) {
                            await reader.cancel().catch(() => {});
                            streamController.close();
                            return;
                        }
                        try {
                            const { done, value } = await reader.read();
                            if (done) {
                                req.signal.removeEventListener('abort', onClientAbort);
                                release(myGen, controller);
                                streamController.close();
                                return;
                            }
                            lastActive = Date.now();
                            streamController.enqueue(value);
                        } catch {
                            req.signal.removeEventListener('abort', onClientAbort);
                            release(myGen, controller);
                            try {
                                streamController.close();
                            } catch {
                                // ignore
                            }
                        }
                    },
                    async cancel() {
                        req.signal.removeEventListener('abort', onClientAbort);
                        await reader.cancel().catch(() => {});
                        release(myGen, controller);
                    },
                });

                return new Response(stream, { status: upstreamResp.status, headers: outHeaders });
            },
        });
    } catch {
        // Another instance already owns port 29481
        clearInterval(idleTimer);
    }
}
