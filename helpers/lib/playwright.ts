import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { compact } from './compact.ts';
import type { ResolverHeaders } from './plugin_types.ts';
import './env.ts';

export interface LaunchOptions {
    headless?: boolean;
    args?: string[];
    executablePath?: string;
}

export interface PlaywrightElement {
    evaluate<T>(fn: (el: Element) => T): Promise<T>;
}

export interface PlaywrightRoute {
    request(): { url(): string };
    continue(): Promise<void>;
    abort(): Promise<void>;
}

export interface PlaywrightPage {
    addInitScript(fn: () => void): Promise<void>;
    route(url: string, handler: (route: PlaywrightRoute) => Promise<void> | void): Promise<void>;
    on(event: 'request', listener: (req: { url(): string; headers?: () => ResolverHeaders }) => void): void;
    goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
    waitForSelector(
        selector: string,
        options?: { state?: string; timeout?: number },
    ): Promise<PlaywrightElement | null>;
    waitForTimeout?(ms: number): Promise<void>;
    click?(selector: string, options?: { timeout?: number }): Promise<void>;
    $(selector: string): Promise<PlaywrightElement | null>;
    title(): Promise<string>;
}

export interface PlaywrightContext {
    newPage(): Promise<PlaywrightPage>;
}

export interface PlaywrightBrowser {
    newContext(options?: {
        userAgent?: string;
        viewport?: { width: number; height: number };
        locale?: string;
        extraHTTPHeaders?: Record<string, string>;
    }): Promise<PlaywrightContext>;
    close(): Promise<void>;
}

export interface Playwright {
    chromium: {
        launch(options?: LaunchOptions): Promise<PlaywrightBrowser>;
    };
}

function isPlaywright(value: unknown): value is Playwright {
    if (!value || typeof value !== 'object' || !('chromium' in value)) return false;
    const browser = value.chromium;
    return !!browser && typeof browser === 'object' && 'launch' in browser && typeof browser.launch === 'function';
}

function playwrightCandidates(): string[] {
    const { APPDATA, PLAYWRIGHT_CORE_PATH } = process.env;

    const home = homedir();
    const appData = APPDATA || join(home, 'AppData', 'Roaming');
    const out = [
        join(home, '.bun', 'install', 'global', 'node_modules', 'playwright-core'),
        join(appData, 'npm', 'node_modules', 'playwright-core'),
        join(appData, 'npm', 'node_modules', '@playwright', 'cli', 'node_modules', 'playwright-core'),
        'playwright-core',
        '@playwright/test',
    ];
    if (PLAYWRIGHT_CORE_PATH) out.unshift(PLAYWRIGHT_CORE_PATH);
    return out;
}

function browserCandidates(): string[] {
    const { LOCALAPPDATA, PATH, PLAYWRIGHT_BROWSERS_PATH, MPV_BROWSER_PATH } = process.env;

    const home = homedir();
    const list: string[] = [];

    if (process.platform === 'win32') {
        const localAppData = LOCALAPPDATA || join(home, 'AppData', 'Local');
        list.push(
            'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
            'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
            'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        );
        const msPwDir = join(localAppData, 'ms-playwright');
        if (existsSync(msPwDir)) {
            try {
                for (const entry of readdirSync(msPwDir)) {
                    if (entry.startsWith('chromium-')) {
                        list.push(join(msPwDir, entry, 'chrome-win64', 'chrome.exe'));
                    }
                }
            } catch {}
        }
    } else {
        for (const dir of (PATH || '').split(':')) {
            if (!dir) continue;
            list.push(
                join(dir, 'google-chrome-stable'),
                join(dir, 'google-chrome'),
                join(dir, 'chromium'),
                join(dir, 'chromium-browser'),
            );
        }
        list.push('/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium');
        const pwDirs = [PLAYWRIGHT_BROWSERS_PATH, join(home, '.cache', 'ms-playwright')].filter((d): d is string =>
            Boolean(d),
        );
        for (const pwDir of pwDirs) {
            if (!existsSync(pwDir)) continue;
            try {
                for (const entry of readdirSync(pwDir)) {
                    if (entry.startsWith('chromium-')) {
                        list.push(
                            join(pwDir, entry, 'chrome-linux64', 'chrome'),
                            join(pwDir, entry, 'chrome-linux', 'chrome'),
                        );
                    }
                }
            } catch {}
        }
    }

    if (MPV_BROWSER_PATH) list.unshift(MPV_BROWSER_PATH);
    return list;
}

export function loadPlaywright(): Playwright | null {
    for (const candidate of playwrightCandidates()) {
        try {
            const mod: unknown = require(candidate);
            if (isPlaywright(mod)) return mod;
        } catch {}
    }
    return null;
}

export function getBrowserExecutablePath(): string | undefined {
    return browserCandidates().find((c) => existsSync(c));
}

export interface SniffMediaOptions {
    timeoutMs?: number;
    referer?: string;
    waitSelector?: string;
    clickSelector?: string;
}

export interface SniffMediaResult {
    url?: string;
    title?: string;
    headers?: ResolverHeaders;
    error?: string;
}

const MEDIA_URL_RE = /\.(?:m3u8|mp4|mpd|webm)(?:[?#]|$)|\/(?:hls|playlist|master|index)[^/]*\.m3u8/i;
const SKIP_SNIFF_RE =
    /(?:\.js|\.css|\.png|\.jpg|\.jpeg|\.webp|\.gif|\.svg|\.woff|doubleclick|googlesyndication|analytics)/i;

export async function sniffMediaUrl(targetUrl: string, opts: SniffMediaOptions = {}): Promise<SniffMediaResult> {
    const pw = loadPlaywright();
    if (!pw) {
        return { error: 'Playwright is not installed (install playwright-core or set PLAYWRIGHT_CORE_PATH)' };
    }
    const executablePath = getBrowserExecutablePath();
    const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? 12000, 2000), 15000);

    let browser: PlaywrightBrowser | null = null;
    try {
        browser = await pw.chromium.launch(
            compact({
                headless: true,
                executablePath,
                args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
            }),
        );
        const context = await browser.newContext(
            compact({
                viewport: { width: 1280, height: 720 },
                locale: 'en-US',
                extraHTTPHeaders: opts.referer ? { Referer: opts.referer } : undefined,
            }),
        );
        const page = await context.newPage();

        let foundUrl: string | undefined;
        let foundHeaders: Record<string, string> | undefined;

        page.on('request', (req) => {
            if (foundUrl) return;
            const u = req.url();
            if (!u.startsWith('http') || SKIP_SNIFF_RE.test(u)) return;
            if (MEDIA_URL_RE.test(u)) {
                foundUrl = u;
                const reqHeaders = req.headers?.();
                if (reqHeaders?.referer) {
                    foundHeaders = { Referer: reqHeaders.referer };
                }
            }
        });

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs }).catch(() => undefined);

        if (!foundUrl && opts.clickSelector && page.click) {
            await page.click(opts.clickSelector, { timeout: 3000 }).catch(() => undefined);
        }

        if (!foundUrl && opts.waitSelector) {
            await page
                .waitForSelector(opts.waitSelector, { state: 'attached', timeout: Math.min(5000, timeoutMs) })
                .catch(() => null);
        }

        if (!foundUrl) {
            const videoEl = (await page.$('video source[src]')) ?? (await page.$('video[src]'));
            if (videoEl) {
                const src = await videoEl.evaluate((el) => el.getAttribute('src') || '');
                if (src && /^https?:\/\//i.test(src)) {
                    foundUrl = src;
                }
            }
        }

        if (!foundUrl && page.waitForTimeout) {
            const deadline = Date.now() + Math.min(4000, timeoutMs / 2);
            while (!foundUrl && Date.now() < deadline) {
                await page.waitForTimeout(250);
            }
        }

        const title = await page.title().catch(() => '');
        if (foundUrl) {
            return compact({
                url: foundUrl,
                title: title || undefined,
                headers: foundHeaders ?? { Referer: targetUrl },
            });
        }
        return { error: 'No media stream detected by Playwright sniffer' };
    } catch (err) {
        return { error: `Playwright sniffer failed: ${err instanceof Error ? err.message : String(err)}` };
    } finally {
        if (browser) await browser.close().catch(() => undefined);
    }
}
