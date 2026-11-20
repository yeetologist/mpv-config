// Run by Bun directly (bun fileditch_playwright_resolver.ts); type-check with `tsc -p .` in the mpv folder.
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

// Find installed Chrome or Edge executable
function getBrowserExecutablePath(): string | undefined {
    return [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        'C:/Users/BAM/AppData/Local/ms-playwright/chromium-1247/chrome-win64/chrome.exe',
    ].find((c) => existsSync(c));
}

async function resolveFileditch(playwright: Playwright, url: string | undefined): Promise<void> {
    if (!url) {
        print({ success: false, error: 'No URL provided' });
        return;
    }

    const launchOptions: LaunchOptions = {
        headless: true,
        args: [
            '--disable-blink-features=AutomationControlled',
            '--no-sandbox',
            '--disable-web-security',
            '--disable-features=IsolateOrigins,site-per-process',
        ],
        executablePath: getBrowserExecutablePath(),
    };

    let browser: Awaited<ReturnType<Playwright['chromium']['launch']>> | null = null;
    try {
        browser = await playwright.chromium.launch(launchOptions);
        const context = await browser.newContext({
            userAgent:
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
            viewport: { width: 1280, height: 720 },
            locale: 'en-US',
        });

        const page = await context.newPage();

        // Evade basic automation detection
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });

        // Wait for WebAssembly proof-of-work to solve and stream element to attach.
        // .gone/.simplock: FileDitch's own "unavailable"/removed page - stop at once instead of timing out.
        const selector =
            'a[href*="sunscreenisvital.live"], a.btn-main, video source[src], video[src], .gone, .simplock';
        const el = await page.waitForSelector(selector, { state: 'attached', timeout: 35000 });

        if (el && (await el.evaluate((e) => e.matches('.gone, .simplock')))) {
            const reason = (await el.evaluate((e) => ((e.querySelector('h2') ?? e) as HTMLElement).textContent || ''))
                .trim()
                .split('\n')[0];
            print({ success: false, error: `FileDitch: ${reason || 'file unavailable'}` });
            return;
        }

        // Anchors give href; <video>/<source> give src/currentSrc.
        const linkOf = (e: Element): string =>
            e instanceof HTMLAnchorElement
                ? e.href
                : (e as HTMLVideoElement).src || (e as HTMLVideoElement).currentSrc || '';

        let streamUrl: string | null = el ? await el.evaluate(linkOf) : null;

        // If selector was a generic button, check if it points to download
        if (!streamUrl?.includes('sunscreenisvital.live')) {
            const downloadLink = await page.$('a[href*="sunscreenisvital.live"]');
            if (downloadLink) streamUrl = await downloadLink.evaluate(linkOf);
        }

        if (!streamUrl) {
            const videoEl = await page.$('video source[src], video[src]');
            if (videoEl) streamUrl = await videoEl.evaluate(linkOf);
        }

        const title = (await page.title()).split('—')[0].split('|')[0].trim();

        if (streamUrl) {
            print({ success: true, url: streamUrl, name: title || 'FileDitch Video' });
        } else {
            print({ success: false, error: 'Could not extract direct stream URL from verified page' });
        }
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
void resolveFileditch(playwright, process.argv[2]);
