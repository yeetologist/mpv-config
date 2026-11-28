/**
 * Shared Playwright loader & local Chromium/Edge executable discovery.
 * Resolves global Bun/npm installs dynamically from the user's home/APPDATA dirs.
 */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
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
    on(event: 'request', listener: (req: { url(): string }) => void): void;
    goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
    waitForSelector(
        selector: string,
        options?: { state?: string; timeout?: number },
    ): Promise<PlaywrightElement | null>;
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

function playwrightCandidates(): string[] {
    const home = homedir();
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
    const out = [
        join(home, '.bun', 'install', 'global', 'node_modules', 'playwright-core'),
        join(appData, 'npm', 'node_modules', 'playwright-core'),
        join(appData, 'npm', 'node_modules', '@playwright', 'cli', 'node_modules', 'playwright-core'),
        'playwright-core',
        '@playwright/test',
    ];
    if (process.env.PLAYWRIGHT_CORE_PATH) out.unshift(process.env.PLAYWRIGHT_CORE_PATH);
    return out;
}

function browserCandidates(): string[] {
    const home = homedir();
    const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    const list = [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    ];
    const msPwDir = join(localAppData, 'ms-playwright');
    if (existsSync(msPwDir)) {
        try {
            for (const entry of readdirSync(msPwDir)) {
                if (entry.startsWith('chromium-')) {
                    list.push(join(msPwDir, entry, 'chrome-win64', 'chrome.exe'));
                }
            }
        } catch {
            // ignore
        }
    }
    if (process.env.MPV_BROWSER_PATH) list.unshift(process.env.MPV_BROWSER_PATH);
    return list;
}

export function loadPlaywright(): Playwright | null {
    for (const candidate of playwrightCandidates()) {
        try {
            const mod = require(candidate) as Partial<Playwright>;
            if (mod?.chromium) return mod as Playwright;
        } catch {
            // Try next candidate
        }
    }
    return null;
}

export function getBrowserExecutablePath(): string | undefined {
    return browserCandidates().find((c) => existsSync(c));
}
