/**
 * PPV.st / taifood-blog.asia live stream resolver for mpv.
 *
 * Queries api.ppv.st/api/streams (with api.ppv.cx fallback) for title, parent stream_id,
 * and embed iframe URL, uses in-process Playwright to capture the .m3u8 URL, and spawns
 * a short-lived local Bun.serve HTTP proxy that strips the CDN's fake RIFF/WEBPVP8L
 * header from each MPEG-TS segment.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import { getBrowserExecutablePath, type LaunchOptions, loadPlaywright } from '../lib/playwright.ts';

const PPV_DOMAINS = new Set(['ppv.st', 'ppv.tj', 'ppvs.pk', 'ppv.rw', 'ppv.ms', 'ppv.bi', 'ppv.ug']);
const EMBED_DOMAINS = new Set(['taifood-blog.asia']);
const API_ENDPOINTS = ['https://api.ppv.st/api/streams', 'https://api.ppv.cx/api/streams'];

interface RawSubstream {
    id?: number | string;
    name?: string;
    uri_name?: string;
    iframe?: string;
}

interface RawStream {
    id?: number | string;
    name?: string;
    uri_name?: string;
    iframe?: string;
    substreams?: RawSubstream[];
}

async function lookupPpvStream(
    uriName: string,
): Promise<{ name: string | null; iframe: string | null; streamId: string | number | null }> {
    const target = uriName.replace(/^\/+|\/+$/g, '');
    for (const endpoint of API_ENDPOINTS) {
        try {
            const resp = await fetchWithTimeout(endpoint, {
                headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' },
                timeoutMs: 8000,
            });
            if (!resp.ok) continue;
            const data = (await resp.json()) as { streams?: Array<{ streams?: RawStream[] }> };
            for (const cat of data.streams ?? []) {
                for (const stream of cat.streams ?? []) {
                    const parentId = stream.id ?? null;
                    if ((stream.uri_name ?? '').replace(/^\/+|\/+$/g, '') === target) {
                        return { name: stream.name ?? null, iframe: stream.iframe ?? null, streamId: parentId };
                    }
                    for (const sub of stream.substreams ?? []) {
                        if ((sub.uri_name ?? '').replace(/^\/+|\/+$/g, '') === target) {
                            return {
                                name: sub.name || stream.name || null,
                                iframe: sub.iframe ?? null,
                                streamId: parentId,
                            };
                        }
                    }
                }
            }
        } catch {
            // Try fallback endpoint
        }
    }
    return { name: null, iframe: null, streamId: null };
}

async function captureM3u8WithPlaywright(embedUrl: string, referer: string): Promise<ResolverResult> {
    const playwright = loadPlaywright();
    if (!playwright) return { success: false, error: 'playwright-core not found' };

    const launchOptions: LaunchOptions = {
        headless: true,
        args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
        executablePath: getBrowserExecutablePath(),
    };

    let browser: Awaited<ReturnType<typeof playwright.chromium.launch>> | null = null;
    try {
        browser = await playwright.chromium.launch(launchOptions);
        const context = await browser.newContext({
            userAgent: DEFAULT_USER_AGENT,
            viewport: { width: 1280, height: 720 },
            locale: 'en-US',
            extraHTTPHeaders: referer ? { Referer: referer } : {},
        });

        const page = await context.newPage();
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        const embedHost = new URL(embedUrl).hostname;
        await page.route('**/*', (route) => {
            const reqUrl = route.request().url();
            if (reqUrl.includes('.m3u8')) return route.continue();
            try {
                const host = new URL(reqUrl).hostname;
                if (host === embedHost || host.endsWith(`.${embedHost}`)) return route.continue();
            } catch {
                // abort below
            }
            return route.abort();
        });

        const m3u8Promise = new Promise<string>((resolveM3u8, rejectM3u8) => {
            const timer = setTimeout(() => rejectM3u8(new Error('Timed out waiting for .m3u8 stream request')), 25000);
            page.on('request', (req) => {
                const reqUrl = req.url();
                if (/\.m3u8(\?|$)/i.test(reqUrl)) {
                    clearTimeout(timer);
                    resolveM3u8(reqUrl);
                }
            });
        });

        const navPromise = page.goto(embedUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        const [streamUrl] = await Promise.all([m3u8Promise, navPromise]);
        return { success: true, url: streamUrl };
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
        await browser?.close().catch(() => {});
    }
}

export function stripFakeHeader(data: Uint8Array): Uint8Array {
    if (data.length > 0 && data[0] === 0x47) return data;
    const limit = Math.min(data.length - 376, 512);
    for (let i = 0; i < limit; i++) {
        if (data[i] === 0x47 && data[i + 188] === 0x47 && data[i + 376] === 0x47) {
            return data.subarray(i);
        }
    }
    return data;
}

async function fetchBytes(url: string, referer: string): Promise<{ bytes: Uint8Array; finalUrl: string }> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    if (referer) headers.Referer = referer;
    const resp = await fetchWithTimeout(url, { headers, timeoutMs: 15000 });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return { bytes: new Uint8Array(await resp.arrayBuffer()), finalUrl: resp.url || url };
}

async function resolveMediaPlaylist(masterUrl: string, referer: string): Promise<{ text: string; baseUrl: string }> {
    let { bytes, finalUrl } = await fetchBytes(masterUrl, referer);
    let text = new TextDecoder().decode(bytes);
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));
    if (text.includes('#EXT-X-STREAM-INF') && lines.length > 0) {
        const mediaUrl = new URL(lines[lines.length - 1], finalUrl).toString();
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

            if (parsed.pathname === '/ping') {
                return new Response('ok', { status: 200 });
            }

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
                    const clean = stripFakeHeader(bytes);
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

export async function resolve(url: string): Promise<ResolverResult> {
    if (!url) return { success: false, error: 'No URL provided' };

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { success: false, error: `Invalid URL: ${url}` };
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname || '/';

    let title: string | null = null;
    let embedUrl: string | null = null;
    let streamId: string | number | null = null;
    let referer = 'https://ppv.st/';

    if (PPV_DOMAINS.has(host)) {
        if (!path.startsWith('/live/')) return { success: false, error: `Unsupported PPV path: ${path}` };
        const uriName = path.slice('/live/'.length).replace(/^\/+|\/+$/g, '');
        if (!uriName) return { success: false, error: 'Missing stream path after /live/' };
        referer = `${parsed.protocol}//${host}/`;
        const meta = await lookupPpvStream(uriName);
        title = meta.name;
        embedUrl = meta.iframe || `https://taifood-blog.asia/embed/${uriName}`;
        streamId = meta.streamId;
    } else if (EMBED_DOMAINS.has(host)) {
        embedUrl = url;
        title = path.replace(/\/+$/, '').split('/').pop() || 'PPV Stream';
    } else {
        return { success: false, error: `Unsupported host: ${host}` };
    }

    const pwRes = await captureM3u8WithPlaywright(embedUrl, referer);
    if (!pwRes.success || typeof pwRes.url !== 'string') {
        return { success: false, error: pwRes.error || 'Failed to capture .m3u8 stream' };
    }

    const embedOrigin = `${new URL(embedUrl).origin}/`;
    const proxyUrl = await startProxy(pwRes.url, embedOrigin);
    if (!proxyUrl) return { success: false, error: 'Failed to start local HLS proxy' };

    const out: ResolverResult = { success: true, url: proxyUrl };
    if (title) out.name = title;
    if (streamId !== null) out.stream_id = streamId;
    return out;
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target), 35, 'PPV');
}

if (import.meta.main) {
    if (process.argv[2] === '--proxy' && process.argv.length >= 5) {
        runProxy(Number.parseInt(process.argv[3], 10), process.argv[4], process.argv[5] || '');
    } else if (process.argv.length < 3) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
    } else {
        console.log(JSON.stringify(await cli(process.argv[2])));
    }
}
