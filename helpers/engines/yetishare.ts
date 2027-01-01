import { compact } from '../lib/compact.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { required } from '../lib/required.ts';
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge, looksOffline } from './generic_media.ts';

export function extractYetiDownloadUrl(html: string, baseUrl: string): string | null {
    for (const re of [
        /window\.location(?:\.href)?\s*=\s*["']([^"']*download_token=[^"']+)["']/i,
        /href=["']([^"']*download_token=[^"']+)["']/i,
        /href=["']([^"']+\?d=1[^"']*)["']/i,
        /openUrl\s*\(\s*["']([^"']+)["']\s*\)/i,
    ]) {
        const m = re.exec(html);
        if (m) {
            try {
                return new URL(unescapeHtml(required(m[1])), baseUrl).toString();
            } catch {}
        }
    }
    return null;
}

export function isYetiPasswordProtected(html: string): boolean {
    return /id=["']filePassword["']|name=["']filePassword["']|Enter\s+file\s+password/i.test(html);
}

export function extractYetiCountdown(html: string): number {
    const m = /var\s+seconds\s*=\s*(\d+)/i.exec(html) ?? /download-timer-seconds[^>]*>(\d+)</i.exec(html);
    return m ? Number.parseInt(required(m[1]), 10) : 0;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const firstResp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers,
        redirect: 'manual',
        timeoutMs: 15000,
    });
    const firstLoc = firstResp.headers.get('location');
    if (firstLoc && firstResp.status >= 300 && firstResp.status < 400) {
        const target = new URL(firstLoc, ctx.url).toString();
        if (target.includes('download_token=')) {
            return { success: true, url: target, referer: ctx.url };
        }
    }

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: file not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    if (isYetiPasswordProtected(html)) {
        return {
            success: false,
            error: `${ctx.entry.id}: file is password protected`,
            password_required: true,
        };
    }

    const directToken = extractYetiDownloadUrl(html, pageUrl);
    if (directToken) {
        const waitSec = extractYetiCountdown(html);
        if (waitSec > 15) {
            return { success: false, error: `${ctx.entry.id}: countdown ${waitSec}s exceeds 15s cap` };
        }
        if (waitSec > 0) await Bun.sleep(waitSec * 1000);
        return compact({
            success: true,
            url: directToken,
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
        });
    }

    const sep = pageUrl.includes('?') ? '&' : '?';
    const d1Url = `${pageUrl}${sep}d=1`;
    try {
        const d1Resp = await fetchWithTimeout(d1Url, {
            jar: ctx.jar,
            headers: { ...headers, Referer: pageUrl },
            redirect: 'manual',
            timeoutMs: 12000,
        });
        const d1Loc = d1Resp.headers.get('location');
        if (d1Loc && d1Resp.status >= 300 && d1Resp.status < 400) {
            return compact({
                success: true,
                url: new URL(d1Loc, d1Url).toString(),
                name: title,
                referer: pageUrl,
                headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
            });
        }
        if (d1Resp.ok) {
            const d1Html = await d1Resp.text();
            const d1Token = extractYetiDownloadUrl(d1Html, d1Url);
            if (d1Token) {
                return compact({ success: true, url: d1Token, name: title, referer: pageUrl });
            }
        }
    } catch {}

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return compact({ success: true, url: required(cands[0]).url, name: title, referer: pageUrl });
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
    }
    if (looksOffline(html)) {
        return { success: false, error: `${ctx.entry.id}: file offline or removed` };
    }

    return { success: false, error: `${ctx.entry.id}: unable to extract YetiShare download link` };
}

export async function crawlYetiShareFolder(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html) || ctx.entry.id;
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const m of html.matchAll(
        /data-file-url=["']([^"']+)["']|href=["'](https?:\/\/[^"']+\/[A-Za-z0-9]{8,20})["']/gi,
    )) {
        const raw = m[1] || m[2];
        if (!raw) continue;
        try {
            const abs = new URL(unescapeHtml(raw), pageUrl).toString();
            if (!seen.has(abs)) {
                seen.add(abs);
                items.push({ url: abs });
            }
        } catch {}
    }

    if (items.length === 0) {
        return { success: false, error: `${ctx.entry.id}: no files found in YetiShare folder` };
    }
    return { success: true, title, items };
}
