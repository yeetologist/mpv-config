/**
 * MightyScriptAdLinkFly engine (~21 link shortener decrypters).
 * Port of JDownloader's decrypter/MightyScriptAdLinkFly.java:
 * - Fetches shortlink page with CookieJar
 * - Extracts #go-link form (action `/links/go`) hidden inputs
 * - Fails fast on captcha; caps countdown wait at <=15s
 * - POSTs `/links/go` with X-Requested-With: XMLHttpRequest -> JSON `{ status: "success", url }`
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../lib/plugin_types.ts';
import { hasCaptchaChallenge } from './generic_media.ts';

export interface AdLinkFlyForm {
    action: string;
    fields: Record<string, string>;
    waitSeconds: number;
}

export function parseAdLinkFlyForm(html: string): AdLinkFlyForm | null {
    for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const attrs = fm[1];
        const body = fm[2];
        const isGoLink = /id=["']go-link["']|action=["'][^"']*\/links\/go["']/i.test(attrs);
        if (!isGoLink) continue;

        const fields: Record<string, string> = {};
        for (const inp of body.matchAll(/<input\b([^>]*)>/gi)) {
            const a = inp[1];
            const nameM = /\bname=["']([^"']+)["']/i.exec(a);
            if (!nameM) continue;
            const valM = /\bvalue=["']([^"']*)["']/i.exec(a);
            fields[nameM[1]] = valM ? unescapeHtml(valM[1]) : '';
        }
        const actionM = /\baction=["']([^"']+)["']/i.exec(attrs);
        const timerM =
            /id=["']timer["'][^>]*>\s*(\d+)\s*</i.exec(html) ?? /"counter_value"\s*:\s*"?(\d+)"?/i.exec(html);
        const waitSeconds = timerM ? Number.parseInt(timerM[1], 10) : 0;
        return {
            action: actionM ? unescapeHtml(actionM[1]) : '/links/go',
            fields,
            waitSeconds,
        };
    }
    return null;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const baseHeaders: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers: baseHeaders, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: shortlink not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const form = parseAdLinkFlyForm(html);

    if (!form) {
        if (hasCaptchaChallenge(html)) {
            return {
                success: false,
                error: `${ctx.entry.id}: captcha required before shortlink`,
                captcha_required: true,
            };
        }
        return { success: false, error: `${ctx.entry.id}: AdLinkFly /links/go form not found` };
    }

    if (hasCaptchaChallenge(html) && !form.fields['g-recaptcha-response']) {
        return { success: false, error: `${ctx.entry.id}: shortlink requires captcha`, captcha_required: true };
    }

    const flagWait = typeof ctx.entry.flags?.waitSeconds === 'number' ? ctx.entry.flags.waitSeconds : 0;
    const waitSec = Math.max(form.waitSeconds, flagWait);
    if (waitSec > 15) {
        return { success: false, error: `${ctx.entry.id}: shortlink wait ${waitSec}s exceeds 15s cap` };
    }
    if (waitSec > 0) {
        await Bun.sleep(waitSec * 1000);
    }

    const postUrl = new URL(form.action, pageUrl).toString();
    const postResp = await fetchWithTimeout(postUrl, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...baseHeaders,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: pageUrl,
        },
        body: new URLSearchParams(form.fields).toString(),
        timeoutMs: 15000,
    });

    const text = await postResp.text();
    try {
        const json = JSON.parse(text) as { status?: string; url?: string; message?: string };
        if (json.status === 'success' && json.url) {
            return {
                success: true,
                items: [{ url: json.url, referer: pageUrl }],
            };
        }
        return { success: false, error: `${ctx.entry.id}: ${json.message || 'AdLinkFly did not return target URL'}` };
    } catch {
        return { success: false, error: `${ctx.entry.id}: invalid JSON response from /links/go` };
    }
}
