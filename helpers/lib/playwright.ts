/**
 * Shared Playwright loader & local Chromium/Edge executable discovery.
 */
import { existsSync } from 'node:fs';

export type Playwright = typeof import('playwright-core');
export type LaunchOptions = NonNullable<Parameters<Playwright['chromium']['launch']>[0]>;

const PLAYWRIGHT_CANDIDATES = [
    'C:/Users/BAM/.bun/install/global/node_modules/playwright-core',
    'C:/Users/BAM/AppData/Roaming/npm/node_modules/playwright-core',
    'C:/Users/BAM/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core',
    'playwright-core',
    '@playwright/test',
];

const BROWSER_CANDIDATES = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Users/BAM/AppData/Local/ms-playwright/chromium-1247/chrome-win64/chrome.exe',
];

export function loadPlaywright(): Playwright | null {
    for (const candidate of PLAYWRIGHT_CANDIDATES) {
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
    return BROWSER_CANDIDATES.find((c) => existsSync(c));
}
