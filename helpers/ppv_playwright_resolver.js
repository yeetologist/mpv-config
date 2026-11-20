const fs = require('fs');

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

async function resolvePpvEmbed(embedUrl, referer) {
    if (!embedUrl) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
        return;
    }

    const execPath = getBrowserExecutablePath();
    const launchOptions = {
        headless: true,
        args: [
            '--disable-blink-features=AutomationControlled',
            '--no-sandbox'
        ]
    };
    if (execPath) {
        launchOptions.executablePath = execPath;
    }

    let browser = null;
    try {
        browser = await chromium.launch(launchOptions);
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            viewport: { width: 1280, height: 720 },
            locale: 'en-US',
            extraHTTPHeaders: referer ? { Referer: referer } : {}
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
                if (host === embedHost || host.endsWith('.' + embedHost)) {
                    return route.continue();
                }
            } catch (e) {}
            return route.abort();
        });

        const m3u8Promise = new Promise((resolve, reject) => {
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

        console.log(JSON.stringify({
            success: true,
            url: streamUrl
        }));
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
const referer = process.argv[3] || 'https://ppv.st/';
resolvePpvEmbed(targetUrl, referer);
