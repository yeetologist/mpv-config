import { createHash } from 'node:crypto';
import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { getBrowserExecutablePath, type LaunchOptions, loadPlaywright } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

function hasLeadingZeroBits(digest: Buffer, need: number): boolean {
    const full = need >> 3;
    const rem = need & 7;
    for (let i = 0; i < full; i++) {
        if (digest[i] !== 0) return false;
    }
    if (rem !== 0) {
        const mask = (0xff << (8 - rem)) & 0xff;
        if (full >= digest.length || (digest.readUInt8(full) & mask) !== 0) return false;
    }
    return true;
}

function solveProofOfWork(challenge: string, diff: number): string | null {
    const prefix = `${challenge}:`;
    const maxIterations = 1 << Math.min(diff + 8, 28);
    for (let nonce = 0; nonce < maxIterations; nonce++) {
        const h = createHash('sha256').update(`${prefix}${nonce}`, 'ascii').digest();
        if (hasLeadingZeroBits(h, diff)) return String(nonce);
    }
    return null;
}

function filenameFromUrl(url: string): string {
    const raw =
        url
            .replace(/\?[\s\S]*$/, '')
            .replace(/\/+$/, '')
            .split('/')
            .pop() || 'FileDitch Video';
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

async function resolveWithPlaywright(url: string): Promise<ResolverResult> {
    const playwright = loadPlaywright();
    if (!playwright) {
        return { success: false, error: 'Playwright resolver: playwright-core not found' };
    }

    const executablePath = getBrowserExecutablePath();
    const launchOptions: LaunchOptions = {
        headless: true,
        args: [
            '--disable-blink-features=AutomationControlled',
            '--no-sandbox',
            '--disable-web-security',
            '--disable-features=IsolateOrigins,site-per-process',
        ],
        ...(executablePath === undefined ? {} : { executablePath }),
    };

    let browser: Awaited<ReturnType<typeof playwright.chromium.launch>> | null = null;
    try {
        browser = await playwright.chromium.launch(launchOptions);
        const context = await browser.newContext({
            userAgent: DEFAULT_USER_AGENT,
            viewport: { width: 1280, height: 720 },
            locale: 'en-US',
        });

        const page = await context.newPage();
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });

        const selector =
            'a[href*="sunscreenisvital.live"], a.btn-main, video source[src], video[src], .gone, .simplock';
        const el = await page.waitForSelector(selector, { state: 'attached', timeout: 35000 });

        if (el && (await el.evaluate((e) => e.matches('.gone, .simplock')))) {
            const reason = (await el.evaluate((e) => (e.querySelector('h2') ?? e).textContent || ''))
                .trim()
                .split('\n')[0];
            return { success: false, error: `FileDitch: ${reason || 'file unavailable'}` };
        }

        const linkOf = (e: Element): string =>
            e instanceof HTMLAnchorElement ? e.href : e instanceof HTMLVideoElement ? e.src || e.currentSrc : '';

        let streamUrl: string | null = el ? await el.evaluate(linkOf) : null;
        if (!streamUrl?.includes('sunscreenisvital.live')) {
            const downloadLink = await page.$('a[href*="sunscreenisvital.live"]');
            if (downloadLink) streamUrl = await downloadLink.evaluate(linkOf);
        }
        if (!streamUrl) {
            const videoEl = await page.$('video source[src], video[src]');
            if (videoEl) streamUrl = await videoEl.evaluate(linkOf);
        }

        const title = (await page.title()).replace(/[—|][\s\S]*$/, '').trim();
        if (streamUrl) {
            return { success: true, url: streamUrl, name: title || 'FileDitch Video' };
        }
        return { success: false, error: 'Playwright resolver: Could not extract direct stream URL from verified page' };
    } catch (err) {
        return {
            success: false,
            error: `Playwright resolver failed: ${err instanceof Error ? err.message : String(err)}`,
        };
    } finally {
        await browser?.close().catch(() => {});
    }
}

export async function resolveUrl(url: string): Promise<ResolverResult> {
    if (!url) return { success: false, error: 'No URL provided' };

    if (url.includes('sunscreenisvital.live')) {
        return { success: true, url, name: filenameFromUrl(url) };
    }

    const jar = new CookieJar();
    let fetchError: string | null = null;

    try {
        const resp = await fetchWithTimeout(url, {
            jar,
            headers: {
                'User-Agent': DEFAULT_USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
            timeoutMs: 8000,
        });

        if (resp.status === 404 || resp.status === 410) {
            return { success: false, error: `File not found (HTTP ${resp.status})` };
        }
        if (resp.status >= 500) {
            return { success: false, error: `Host error (HTTP ${resp.status}); try again later` };
        }

        let pageHtml = await resp.text();
        const finalUrl = resp.url || url;

        if (
            /<h2>\s*File unreachable\s*<\/h2>/i.test(pageHtml) ||
            />\s*This file has probably been removed/i.test(pageHtml)
        ) {
            return { success: false, error: 'File unreachable or removed' };
        }

        for (let attempt = 0; attempt < 3; attempt++) {
            if (!pageHtml.includes('pow_challenge')) break;
            const chalM =
                /name=["']pow_challenge["'][^>]+value=["']([^"']+)["']/.exec(pageHtml) ||
                /value=["']([^"']+)["'][^>]+name=["']pow_challenge["']/.exec(pageHtml);
            const diffM =
                /name=["']pow_diff["'][^>]+value=["'](\d+)["']/.exec(pageHtml) ||
                /value=["'](\d+)["'][^>]+name=["']pow_diff["']/.exec(pageHtml);
            if (!chalM?.[1] || !diffM?.[1]) break;

            const nonce = solveProofOfWork(chalM[1], Number.parseInt(diffM[1], 10));
            if (!nonce) break;

            const fields: Record<string, string> = {
                pow_challenge: chalM[1],
                pow_diff: diffM[1],
                pow_nonce: nonce,
            };
            const formM = /<form\b[^>]*>(?:(?!<\/form>)[\s\S])*?pow_challenge[\s\S]*?<\/form>/i.exec(pageHtml);
            if (formM) {
                for (const tagM of formM[0].matchAll(/<input\b[^>]*>/gi)) {
                    const nameM = /name=["']([^"']+)["']/i.exec(tagM[0]);
                    if (!nameM) continue;
                    const valM = /value=["']([^"']*)["']/i.exec(tagM[0]);
                    fields[required(nameM[1])] = valM ? unescapeHtml(required(valM[1])) : '';
                }
                Object.assign(fields, { pow_nonce: nonce });
            }

            const resp2 = await fetchWithTimeout(finalUrl, {
                method: 'POST',
                body: new URLSearchParams(fields).toString(),
                jar,
                headers: {
                    'User-Agent': DEFAULT_USER_AGENT,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Referer: finalUrl,
                },
                timeoutMs: 8000,
            });
            pageHtml = await resp2.text();
        }

        const jsM = /var\s+u\s*=\s*\[([\s\S]*?)\]\.join\(["']["']\)/.exec(pageHtml);
        if (jsM) {
            const dllink = required(jsM[1])
                .replaceAll('","', '')
                .replaceAll("','", '')
                .replaceAll('"', '')
                .replaceAll("'", '')
                .replaceAll('\\', '')
                .trim();
            if (dllink.startsWith('http')) {
                return { success: true, url: dllink, name: filenameFromUrl(dllink) };
            }
        }

        for (const pat of [
            /<source[^>]+src=["'](https?:\/\/[^"']+)["']/i,
            /<a[^>]+class=["'][^"']*btn-main[^"']*["'][^>]+href=["'](https?:\/\/[^"']+)["']/i,
            /<a[^>]+href=["'](https?:\/\/sunscreenisvital\.live\/[^"']+)["']/i,
        ]) {
            const m = pat.exec(pageHtml);
            if (m) {
                const dllink = unescapeHtml(required(m[1])).trim();
                return { success: true, url: dllink, name: filenameFromUrl(dllink) };
            }
        }
    } catch (err) {
        fetchError = err instanceof Error ? err.message : String(err);
    }

    const pwRes = await resolveWithPlaywright(url);
    if (pwRes.success) return pwRes;
    if (pwRes.error) return pwRes;

    const detail = fetchError ? ` (plain fetch failed: ${fetchError})` : '';
    return { success: false, error: `Failed to solve FileDitch WebAssembly challenge${detail}` };
}

export const deadlineSec = 75;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    const target = process.argv[2] || '';
    console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(target), deadlineSec, 'FileDitchCom')));
}
