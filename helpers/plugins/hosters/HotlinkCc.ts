import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { extractXfsDirectLink, parseXfsForm, resolve as resolveXfs } from '../../engines/xfs.ts';
import { compact } from '../../lib/compact.ts';
import type { CookieJar } from '../../lib/http.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function requiresHotlinkAntiBot(html: string): boolean {
    return /window\.location\.reload/.test(html);
}

export function getHotlinkJHash(code: number): number {
    let x = 123456789;
    let k = 0;
    for (let i = 0; i < 1677696; i++) {
        x = ((x + code) ^ (x + (x % 3) + (x % 17) + code) ^ i) % 16776960;
        if (x % 117 === 0) {
            k = (k + 1) % 1111;
        }
    }
    return k;
}

export function applyHotlinkAntiBot(html: string, jar: CookieJar, userAgent: string): number {
    if (!requiresHotlinkAntiBot(html)) return 0;
    const jsP = jar.get('__js_p_');
    if (!jsP) return 0;
    const comma = jsP.indexOf(',');
    const codeStr = comma > 0 ? jsP.slice(0, comma) : jsP;
    const code = Number.parseInt(codeStr, 10);
    if (!Number.isFinite(code)) return 0;
    jar.set('__jhash_', String(getHotlinkJHash(code)));
    jar.set('__jua_', encodeURIComponent(userAgent));
    const waitM = /,\s*1\s*\*\s*(\d{4})\);/.exec(html);
    return waitM ? Number.parseInt(required(waitM[1]), 10) : 1000;
}

export function extractHotlinkDirectLink(html: string, baseUrl: string): string | null {
    return extractXfsDirectLink(html, baseUrl) ?? extractMediaCandidates(html, baseUrl)[0]?.url ?? null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
    };

    let resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: file not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    let pageUrl = resp.url || ctx.url;
    let html = await resp.text();
    const waitMs = applyHotlinkAntiBot(html, ctx.jar, DEFAULT_USER_AGENT);
    if (waitMs > 0) {
        await Bun.sleep(waitMs);
        resp = await fetchWithTimeout(pageUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) {
            return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} after anti-bot reload` };
        }
        pageUrl = resp.url || pageUrl;
        html = await resp.text();
        if (requiresHotlinkAntiBot(html)) {
            return { success: false, error: `${ctx.entry.id}: anti-bot challenge failed` };
        }
    }

    const title = extractPageTitle(html);

    const form = parseXfsForm(html, 'download_orig');
    if (form) {
        if ('method_premium' in form.fields) form.fields.method_premium = '';
        const postUrl = form.action ? new URL(form.action, pageUrl).toString() : pageUrl;
        const post = await fetchWithTimeout(postUrl, {
            method: 'POST',
            jar: ctx.jar,
            redirect: 'manual',
            headers: {
                ...headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: pageUrl,
            },
            body: new URLSearchParams(form.fields).toString(),
            timeoutMs: 15000,
        });
        const loc = post.headers.get('location');
        if (loc && post.status >= 300 && post.status < 400) {
            return compact({ success: true, url: new URL(loc, postUrl).toString(), name: title, referer: pageUrl });
        }
        const postUrlFinal = post.url || postUrl;
        const postHtml = await post.text();
        const direct = extractHotlinkDirectLink(postHtml, postUrlFinal);
        if (direct) {
            return compact({
                success: true,
                url: direct,
                name: title,
                referer: postUrlFinal,
                headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: postUrlFinal } : undefined,
            });
        }
        if (hasCaptchaChallenge(postHtml)) {
            return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
        }
    }

    const stream = extractMediaCandidates(html, pageUrl)[0];
    if (stream) {
        return compact({
            success: true,
            url: stream.url,
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : undefined,
        });
    }

    return resolveXfs(ctx);
}
