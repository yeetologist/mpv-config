const fs = require('fs');
const path = require('path');

// Locate playwright-core from @playwright/cli or local node_modules
let playwrightCore = null;
const possiblePlaywrightPaths = [
    'C:/Users/BAM/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core',
    'playwright-core',
    '@playwright/test'
];

for (const p of possiblePlaywrightPaths) {
    try {
        playwrightCore = require(p);
        if (playwrightCore && playwrightCore.chromium) break;
    } catch (e) {}
}

if (!playwrightCore || !playwrightCore.chromium) {
    console.log(JSON.stringify({ success: false, error: 'playwright-core not found' }));
    process.exit(1);
}

const { chromium } = playwrightCore;

// Find installed Chrome or Edge executable
function getBrowserExecutablePath() {
    const candidates = [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        'C:/Users/BAM/AppData/Local/ms-playwright/chromium-1247/chrome-win64/chrome.exe'
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) {
            return c;
        }
    }
    return undefined;
}

async function resolveFileditch(url) {
    if (!url) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
        return;
    }

    const execPath = getBrowserExecutablePath();
    const launchOptions = {
        headless: true,
        args: [
            '--disable-blink-features=AutomationControlled',
            '--no-sandbox',
            '--disable-web-security',
            '--disable-features=IsolateOrigins,site-per-process'
        ]
    };
    if (execPath) {
        launchOptions.executablePath = execPath;
    }

    let browser = null;
    try {
        browser = await chromium.launch(launchOptions);
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
            viewport: { width: 1280, height: 720 },
            locale: 'en-US'
        });

        const page = await context.newPage();

        // Evade basic automation detection
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        // Navigate to the target page
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });

        // Wait for WebAssembly proof-of-work to solve and stream element to attach
        const selector = 'a[href*="sunscreenisvital.live"], a.btn-main, video source[src], video[src]';
        const el = await page.waitForSelector(selector, { state: 'attached', timeout: 35000 });

        let streamUrl = null;
        if (el) {
            const tagName = await el.evaluate(e => e.tagName.toLowerCase());
            if (tagName === 'a') {
                streamUrl = await el.evaluate(e => e.href);
            } else {
                streamUrl = await el.evaluate(e => e.src || e.currentSrc);
            }
        }

        // If selector was a generic button, check if it points to download
        if (!streamUrl || !streamUrl.includes('sunscreenisvital.live')) {
            const downloadLink = await page.$('a[href*="sunscreenisvital.live"]');
            if (downloadLink) {
                streamUrl = await downloadLink.evaluate(e => e.href);
            }
        }

        if (!streamUrl) {
            const videoEl = await page.$('video source[src], video[src]');
            if (videoEl) {
                streamUrl = await videoEl.evaluate(e => e.src || e.currentSrc);
            }
        }

        let title = await page.title();
        if (title) {
            title = title.split('—')[0].split('|')[0].trim();
        }

        if (streamUrl) {
            console.log(JSON.stringify({
                success: true,
                url: streamUrl,
                name: title || 'FileDitch Video'
            }));
        } else {
            console.log(JSON.stringify({
                success: false,
                error: 'Could not extract direct stream URL from verified page'
            }));
        }
    } catch (err) {
        console.log(JSON.stringify({
            success: false,
            error: err.message
        }));
    } finally {
        if (browser) {
            try {
                await browser.close();
            } catch (e) {}
        }
    }
}

const targetUrl = process.argv[2];
resolveFileditch(targetUrl);
