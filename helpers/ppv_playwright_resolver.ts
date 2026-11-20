// Run by Bun directly (bun ppv_playwright_resolver.ts); type-check with `tsc -p .` in the mpv folder.
import { existsSync } from 'node:fs';

type Playwright = typeof import('playwright-core');
type LaunchOptions = NonNullable<Parameters<Playwright['chromium']['launch']>[0]>;

function print(result: Record<string, unknown>): void {
    console.log(JSON.stringify(result));
}

// Locate playwright-core from @playwright/cli or local node_modules
function loadPlaywright(): Playwright | null {
    for (const p of [
        'C:/Users/BAM/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core',
        'playwright-core',
        '@playwright/test',
    ]) {
        try {
            const mod = require(p) as Partial<Playwright>;
            if (mod?.chromium) return mod as Playwright;
        } catch {
            // try the next location
        }
    }
    return null;
}

function getBrowserExecutablePath(): string | undefined {
    return [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        'C:/Users/BAM/AppData/Local/ms-playwright/chromium-1247/chrome-win64/chrome.exe',
    ].find((c) => existsSync(c));
}

async function resolvePpvEmbed(playwright: Playwright, embedUrl: string | undefined, referer: string): Promise<void> {
    if (!embedUrl) {
        print({ success: false, error: 'No URL provided' });
        return;
    }

    const launchOptions: LaunchOptions = {
        headless: true,
        args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
        executablePath: getBrowserExecutablePath(),
    };

    let browser: Awaited<ReturnType<Playwright['chromium']['launch']>> | null = null;
    try {
        browser = await playwright.chromium.launch(launchOptions);
        const context = await browser.newContext({
            userAgent:
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            viewport: { width: 1280, height: 720 },
            locale: 'en-US',
            extraHTTPHeaders: referer ? { Referer: referer } : {},
        });

        const page = await context.newPage();

        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        // Abort unrelated ad/tracker requests so the embed resolves faster
        const embedHost = new URL(embedUrl).hostname;
        await page.route('**/*', (route) => {
            const reqUrl = route.request().url();
            if (reqUrl.includes('.m3u8')) {
                return route.continue();
            }
            try {
                const host = new URL(reqUrl).hostname;
                if (host === embedHost || host.endsWith(`.${embedHost}`)) {
                    return route.continue();
                }
            } catch {
                // unparsable URL: abort it below
            }
            return route.abort();
        });

        const m3u8Promise = new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new Error('Timed out waiting for .m3u8 stream request'));
            }, 25000);

            page.on('request', (req) => {
                const reqUrl = req.url();
                if (/\.m3u8(\?|$)/i.test(reqUrl)) {
                    clearTimeout(timer);
                    resolve(reqUrl);
                }
            });
        });

        const navPromise = page.goto(embedUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        const [streamUrl] = await Promise.all([m3u8Promise, navPromise]);

        print({ success: true, url: streamUrl });
    } catch (err) {
        print({ success: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
        await browser?.close().catch(() => {});
    }
}

const playwright = loadPlaywright();
if (!playwright) {
    print({ success: false, error: 'playwright-core not found' });
    process.exit(1);
}
void resolvePpvEmbed(playwright, process.argv[2], process.argv[3] || 'https://ppv.st/');
