/**
 * Declarative Java-spec file/API/form hoster engine (`jd_file_spec`).
 * Uses per-plugin regexes, JSON keys, form selectors, redirect & offline flags extracted
 * directly from each plugin's .java source in jdownloader_mirror.
 */
import { getPluginAuth } from '../lib/cookies.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext, PluginSpec } from '../lib/plugin_types.ts';
import { extractSpecJsonUrls, getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge, looksOffline } from './generic_media.ts';

export interface ParsedGenericForm {
    action: string;
    method: string;
    fields: Record<string, string>;
}

export function findMatchingForm(html: string, formMatch?: string): ParsedGenericForm | null {
    for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const attrs = fm[1];
        const body = fm[2];
        const actionM = /\baction=["']([^"']*)["']/i.exec(attrs);
        const methodM = /\bmethod=["']([^"']*)["']/i.exec(attrs);
        const action = actionM ? unescapeHtml(actionM[1]) : '';
        const method = (methodM ? methodM[1] : 'POST').toUpperCase();

        const matches = formMatch
            ? attrs.toLowerCase().includes(formMatch.toLowerCase()) ||
              body.toLowerCase().includes(formMatch.toLowerCase())
            : /download|free|get_file|file_id/i.test(attrs + body);
        if (!matches) continue;

        const fields: Record<string, string> = {};
        for (const inp of body.matchAll(/<input\b([^>]*)>/gi)) {
            const a = inp[1];
            const nameM = /\bname=["']([^"']+)["']/i.exec(a);
            if (!nameM) continue;
            const valM = /\bvalue=["']([^"']*)["']/i.exec(a);
            fields[nameM[1]] = valM ? unescapeHtml(valM[1]) : '';
        }
        return { action, method, fields };
    }
    return null;
}

export function extractDirectFileUrlFromHtml(html: string, pageUrl: string, spec: PluginSpec): string | null {
    const specUrls = runSpecRegexes(html, spec.regexes, pageUrl);
    const jsonUrls = extractSpecJsonUrls(html, spec.jsonKeys, pageUrl);
    for (const u of [...specUrls, ...jsonUrls]) {
        if (u !== pageUrl) return u;
    }

    for (const re of [
        /<a[^>]+(?:id|class)=["'][^"']*(?:download|direct)[-_a-z0-9\s]*["'][^>]*href=["'](https?:\/\/[^"']+)["']/i,
        /<a[^>]+href=["'](https?:\/\/[^"']+\.(?:mp4|mkv|avi|webm|mov|m3u8|mp3|flac|m4a)(?:\?[^"']*)?)["']/i,
    ]) {
        const m = re.exec(html);
        if (m) {
            try {
                const abs = new URL(unescapeHtml(m[1]), pageUrl).toString();
                if (abs !== pageUrl) return abs;
            } catch {
                // continue
            }
        }
    }

    const media = extractMediaCandidates(html, pageUrl);
    return media.length > 0 ? media[0].url : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const spec = getPluginSpec('hoster', ctx.entry.id);
    const auth = getPluginAuth(ctx.entry.id);
    if (spec.cookieLoginOnly && ctx.jar.size === 0 && !auth.cookie && !auth.token) {
        return {
            success: false,
            error: `${ctx.entry.id}: account cookies required (add to cookies.txt or .env)`,
            auth_required: true,
        };
    }

    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    // 1. Direct redirect probe if plugin follows redirects
    if (spec.followsRedirect) {
        const probe = await fetchWithTimeout(ctx.url, {
            jar: ctx.jar,
            headers,
            redirect: 'manual',
            timeoutMs: 12000,
        });
        const loc = probe.headers.get('location');
        if (loc && probe.status >= 300 && probe.status < 400) {
            const target = new URL(loc, ctx.url).toString();
            const ctype = probe.headers.get('content-type') || '';
            if (/\.(?:mp4|mkv|avi|webm|mov|mp3|flac|m3u8)(?:[?#]|$)/i.test(target) || ctype.startsWith('video/')) {
                return { success: true, url: target, referer: ctx.url };
            }
        }
    }

    // 2. Fetch page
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

    if (matchesOfflineSpec(html, spec.offlineRegexes)) {
        return { success: false, error: `${ctx.entry.id}: file offline or removed` };
    }
    if (/<input[^>]+type=["']password["'][^>]*>/i.test(html) && /password/i.test(html)) {
        return { success: false, error: `${ctx.entry.id}: file is password protected`, password_required: true };
    }

    const direct = extractDirectFileUrlFromHtml(html, pageUrl, spec);
    if (direct) {
        const outHeaders: Record<string, string> = { Referer: pageUrl };
        if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();
        return { success: true, url: direct, name: title, referer: pageUrl, headers: outHeaders };
    }

    // 3. Submit matching download form (cap wait <= 15s, fail fast on captcha)
    const form = findMatchingForm(html, spec.formMatch);
    if (form) {
        if (hasCaptchaChallenge(html)) {
            return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
        }
        const waitM = /(?:var\s+(?:count|seconds|wait)\s*=\s*|wait\s+)(\d+)\s*(?:;|sec)/i.exec(html);
        const waitSec = waitM ? Number.parseInt(waitM[1], 10) : 0;
        if (waitSec > 15) {
            return { success: false, error: `${ctx.entry.id}: host enforces ${waitSec}s wait (>15s cap)` };
        }
        if (waitSec > 0) await Bun.sleep(waitSec * 1000);

        const postUrl = form.action ? new URL(form.action, pageUrl).toString() : pageUrl;
        const postResp = await fetchWithTimeout(postUrl, {
            method: form.method === 'GET' ? 'GET' : 'POST',
            jar: ctx.jar,
            redirect: 'manual',
            headers: {
                ...headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: pageUrl,
            },
            body: form.method === 'GET' ? undefined : new URLSearchParams(form.fields).toString(),
            timeoutMs: 15000,
        });
        const loc = postResp.headers.get('location');
        if (loc && postResp.status >= 300 && postResp.status < 400) {
            return {
                success: true,
                url: new URL(loc, postUrl).toString(),
                name: title,
                referer: pageUrl,
            };
        }
        if (postResp.ok) {
            const postHtml = await postResp.text();
            const after = extractDirectFileUrlFromHtml(postHtml, postResp.url || postUrl, spec);
            if (after) {
                return { success: true, url: after, name: title, referer: pageUrl };
            }
        }
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
    }
    if (looksOffline(html)) {
        return { success: false, error: `${ctx.entry.id}: file offline or removed` };
    }
    if (/premium\s+only|upgrade\s+to\s+premium/i.test(html)) {
        return { success: false, error: `${ctx.entry.id}: premium account required`, auth_required: true };
    }

    return { success: false, error: `${ctx.entry.id}: unable to resolve direct file link` };
}
