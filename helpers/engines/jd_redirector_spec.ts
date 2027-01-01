import { compact } from '../lib/compact.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext, PluginSpec } from '../lib/plugin_types.ts';
import { required } from '../lib/required.ts';
import { extractSpecJsonUrls, getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { extractEmbedIframes, extractMediaCandidates, extractPageTitle, hasCaptchaChallenge } from './generic_media.ts';
import { findMatchingForm } from './jd_file_spec.ts';

export function extractRedirectTargetsFromHtml(
    html: string,
    pageUrl: string,
    selfHost: string,
    spec: PluginSpec,
): CrawlItem[] {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    const add = (rawUrl: string) => {
        try {
            const abs = new URL(unescapeHtml(rawUrl).trim(), pageUrl).toString();
            if (!/^https?:\/\//i.test(abs) || abs === pageUrl) return;
            if (seen.has(abs)) return;
            seen.add(abs);
            items.push({ url: abs, referer: pageUrl });
        } catch {}
    };

    const metaM = /<meta[^>]+http-equiv=["']refresh["'][^>]*content=["']\d+\s*;\s*url=([^"']+)["']/i.exec(html);
    if (metaM) add(required(metaM[1]));

    const jsM = /(?:window\.)?location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(html);
    if (jsM) add(required(jsM[1]));

    const atobM = /atob\(\s*["'](aHR0[^"']+)["']\s*\)/.exec(html);
    if (atobM) {
        try {
            const dec = Buffer.from(required(atobM[1]), 'base64').toString('utf8');
            if (/^https?:\/\//i.test(dec)) add(dec);
        } catch {}
    }

    for (const u of runSpecRegexes(html, spec.regexes, pageUrl)) {
        try {
            const h = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
            if (h !== selfHost || /\.(?:mp4|m3u8)(?:[?#]|$)/i.test(u)) add(u);
        } catch {}
    }
    for (const u of extractSpecJsonUrls(html, spec.jsonKeys, pageUrl)) add(u);

    for (const iframeUrl of extractEmbedIframes(html, pageUrl)) add(iframeUrl);

    if (items.length === 0) {
        for (const cand of extractMediaCandidates(html, pageUrl)) add(cand.url);
    }

    return items;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const spec = getPluginSpec('decrypter', ctx.entry.id);
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const probe = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers,
        redirect: 'manual',
        timeoutMs: 12000,
    });
    const loc = probe.headers.get('location');
    if (loc && probe.status >= 300 && probe.status < 400) {
        const target = new URL(loc, ctx.url).toString();
        const targetHost = new URL(target).hostname.toLowerCase().replace(/^www\./, '');
        if (targetHost && targetHost !== ctx.host) {
            return { success: true, items: [{ url: target, referer: ctx.url }] };
        }
    }

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: link not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const finalHost = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (finalHost && finalHost !== ctx.host) {
        return { success: true, items: [{ url: pageUrl, referer: ctx.url }] };
    }

    const html = await resp.text();
    if (matchesOfflineSpec(html, spec.offlineRegexes)) {
        return { success: false, error: `${ctx.entry.id}: link offline or expired` };
    }

    const title = extractPageTitle(html);
    const items = extractRedirectTargetsFromHtml(html, pageUrl, ctx.host, spec);
    if (items.length > 0) {
        return compact({ success: true, title, items });
    }

    const form = findMatchingForm(html, spec.formMatch);
    if (form) {
        if (hasCaptchaChallenge(html)) {
            return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
        }
        const postUrl = form.action ? new URL(form.action, pageUrl).toString() : pageUrl;
        const postResp = await fetchWithTimeout(
            postUrl,
            compact({
                method: form.method === 'GET' ? 'GET' : 'POST',
                jar: ctx.jar,
                redirect: 'manual' as const,
                headers: {
                    ...headers,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Referer: pageUrl,
                },
                body: form.method === 'GET' ? undefined : new URLSearchParams(form.fields).toString(),
                timeoutMs: 15000,
            }),
        );
        const postLoc = postResp.headers.get('location');
        if (postLoc && postResp.status >= 300 && postResp.status < 400) {
            return { success: true, items: [{ url: new URL(postLoc, postUrl).toString(), referer: pageUrl }] };
        }
        if (postResp.ok) {
            const postHtml = await postResp.text();
            const postItems = extractRedirectTargetsFromHtml(postHtml, postResp.url || postUrl, ctx.host, spec);
            if (postItems.length > 0) {
                return compact({ success: true, title, items: postItems });
            }
        }
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
    }
    return { success: false, error: `${ctx.entry.id}: unable to unwrap target URL` };
}
