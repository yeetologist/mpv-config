/**
 * HotlinkCc resolver (hotlink.cc, redirect.codes).
 * Port of JDownloader's hoster/HotlinkCc.java:
 * - Solves the `window.location.reload` anti-bot challenge by deriving the `__jhash_` cookie from
 *   `__js_p_` and setting `__jua_` (JD runPostRequestTask).
 * - Follows JD's free video path: submit the official `op=download_orig` form instead of the
 *   (AES encrypted) streaming player (JD isVideohosterEmbedHTML / getDllinkVideohost).
 * - Falls back to the shared XFileSharingProBasic engine for the classic download1/download2 flow.
 */
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { extractXfsDirectLink, parseXfsForm, resolve as resolveXfs } from '../../engines/xfs.ts';
import type { CookieJar } from '../../lib/http.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC hoster/HotlinkCc.java:483-485 - anti-bot page marker. */
export function requiresHotlinkAntiBot(html: string): boolean {
    return /window\.location\.reload/.test(html);
}

/** JD-SYNC hoster/HotlinkCc.java:487-497 - deterministic challenge code hash. */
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

/**
 * JD-SYNC hoster/HotlinkCc.java:430-481 - set `__jhash_`/`__jua_` from the `__js_p_` cookie and
 * return the reload sleep (ms). Returns 0 when there is no solvable challenge.
 */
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
    return waitM ? Number.parseInt(waitM[1], 10) : 1000;
}

/** Direct media URL from the official download form response. */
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

    // Official video download (free mode: no captcha per JD requiresCaptchaForOfficialVideoDownload()).
    const form = parseXfsForm(html, 'download_orig');
    if (form) {
        // JD-SYNC hoster/HotlinkCc.java:375-389 - one empty method_premium field on the free path.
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
            return { success: true, url: new URL(loc, postUrl).toString(), name: title, referer: pageUrl };
        }
        const postUrlFinal = post.url || postUrl;
        const postHtml = await post.text();
        const direct = extractHotlinkDirectLink(postHtml, postUrlFinal);
        if (direct) {
            return {
                success: true,
                url: direct,
                name: title,
                referer: postUrlFinal,
                headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: postUrlFinal } : undefined,
            };
        }
        if (hasCaptchaChallenge(postHtml)) {
            return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
        }
    }

    const stream = extractMediaCandidates(html, pageUrl)[0];
    if (stream) {
        return {
            success: true,
            url: stream.url,
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : undefined,
        };
    }

    // Classic XFS download1/download2 flow (cookies from the anti-bot step are already in ctx.jar).
    return resolveXfs(ctx);
}
