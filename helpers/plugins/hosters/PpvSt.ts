import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { getBrowserExecutablePath, type LaunchOptions, loadPlaywright } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { ppvStreams } from '../../lib/resolver_schemas.ts';
import * as schema from '../../lib/schema.ts';

const PPV_DOMAINS = new Set(['ppv.st', 'ppv.tj', 'ppvs.pk', 'ppv.rw', 'ppv.ms', 'ppv.bi', 'ppv.ug']);
const EMBED_DOMAINS = new Set(['taifood-blog.asia']);
const API_ENDPOINTS = ['https://api.ppv.st/api/streams', 'https://api.ppv.cx/api/streams'];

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
            const data = schema.read(await schema.response(resp), ppvStreams);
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
        } catch {}
    }
    return { name: null, iframe: null, streamId: null };
}

async function captureM3u8WithPlaywright(embedUrl: string, referer: string): Promise<ResolverResult> {
    const playwright = loadPlaywright();
    if (!playwright) return { success: false, error: 'playwright-core not found' };

    const executablePath = getBrowserExecutablePath();
    const launchOptions: LaunchOptions = {
        headless: true,
        args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
        ...(executablePath === undefined ? {} : { executablePath }),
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
            } catch {}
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
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        ...(referer ? { Referer: referer } : {}),
    };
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

export async function resolveUrl(url: string): Promise<ResolverResult> {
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
    const { url: mediaUrl } = pwRes;
    if (!pwRes.success || typeof mediaUrl !== 'string') {
        return { success: false, error: pwRes.error || 'Failed to capture .m3u8 stream' };
    }

    const embedOrigin = `${new URL(embedUrl).origin}/`;
    const proxyUrl = await startProxy(mediaUrl, embedOrigin);
    if (!proxyUrl) return { success: false, error: 'Failed to start local HLS proxy' };

    return {
        success: true,
        url: proxyUrl,
        ...(title ? { name: title } : {}),
        ...(streamId !== null ? { stream_id: streamId } : {}),
    };
}

export const deadlineSec = 35;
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
        console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(targetUrl), deadlineSec, 'PpvSt')));
    }
}
