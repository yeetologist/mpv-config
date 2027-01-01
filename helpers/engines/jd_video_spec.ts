import { compact } from '../lib/compact.ts';
import { getPluginAuth } from '../lib/cookies.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import { sniffMediaUrl } from '../lib/playwright.ts';
import type { HosterResult, PluginContext, PluginSpec, ResolverHeaders } from '../lib/plugin_types.ts';
import { required } from '../lib/required.ts';
import { extractSpecJsonUrls, getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { unpackAllPackers } from '../lib/unpack.ts';
import {
    extractEmbedIframes,
    extractMediaCandidates,
    extractPageTitle,
    hasCaptchaChallenge,
    looksOffline,
} from './generic_media.ts';

const PLAYABLE_MEDIA_RE = /\.(?:m3u8|mp4|webm|mkv|flv|mpd|mp3|flac|m4a|ogg|opus|wav)(?:[?#]|$)/i;

export function extractVideoFromSpecHtml(
    html: string,
    pageUrl: string,
    spec: PluginSpec,
): { url: string; title?: string } | null {
    const title = extractPageTitle(html);
    const corpus = [html, ...unpackAllPackers(html)].join('\n');

    const specUrls = runSpecRegexes(corpus, spec.regexes, pageUrl);
    const directSpec = specUrls.find((u) => PLAYABLE_MEDIA_RE.test(u));
    if (directSpec) return compact({ url: directSpec, title });

    const jsonUrls = extractSpecJsonUrls(corpus, spec.jsonKeys, pageUrl);
    const directJson = jsonUrls.find((u) => PLAYABLE_MEDIA_RE.test(u));
    if (directJson) return compact({ url: directJson, title });

    const generic = extractMediaCandidates(html, pageUrl);
    if (generic.length > 0) return compact({ url: required(generic[0]).url, title });

    if (spec.isAudio) {
        const audioM = /<(?:audio|source)[^>]+src=["']([^"']+\.(?:mp3|flac|m4a|ogg|opus|wav)[^"']*)["']/i.exec(corpus);
        if (audioM) {
            try {
                return compact({ url: new URL(required(audioM[1]), pageUrl).toString(), title });
            } catch {}
        }
    }

    const fallback = [...specUrls, ...jsonUrls].find((u) => u !== pageUrl);
    if (fallback) return compact({ url: fallback, title });

    return null;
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

    const headers: ResolverHeaders = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: video not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();

    if (matchesOfflineSpec(html, spec.offlineRegexes)) {
        return { success: false, error: `${ctx.entry.id}: video offline or removed` };
    }

    const extracted = extractVideoFromSpecHtml(html, pageUrl, spec);
    if (extracted) {
        const outHeaders: ResolverHeaders = { Referer: pageUrl };
        if (ctx.jar.size > 0) outHeaders.Cookie = ctx.jar.toHeader();
        return compact({
            success: true,
            url: extracted.url,
            name: extracted.title,
            referer: pageUrl,
            headers: outHeaders,
        });
    }

    for (const iframeUrl of extractEmbedIframes(html, pageUrl).slice(0, 2)) {
        try {
            const iResp = await fetchWithTimeout(iframeUrl, {
                jar: ctx.jar,
                headers: { ...headers, Referer: pageUrl },
                timeoutMs: 10000,
            });
            if (!iResp.ok) continue;
            const iHtml = await iResp.text();
            const iRes = extractVideoFromSpecHtml(iHtml, iResp.url || iframeUrl, spec);
            if (iRes) {
                return compact({
                    success: true,
                    url: iRes.url,
                    name: extractPageTitle(html) || iRes.title,
                    referer: iResp.url || iframeUrl,
                    headers: { Referer: iResp.url || iframeUrl },
                });
            }
        } catch {}
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: captcha challenge required`, captcha_required: true };
    }
    if (looksOffline(html)) {
        return { success: false, error: `${ctx.entry.id}: video offline or removed` };
    }

    const sniffed = await sniffMediaUrl(pageUrl, { timeoutMs: 12000, referer: ctx.url });
    if (sniffed.url) {
        return compact({
            success: true,
            url: sniffed.url,
            name: extractPageTitle(html) || sniffed.title,
            referer: sniffed.headers?.Referer || pageUrl,
            headers: sniffed.headers,
        });
    }

    return { success: false, error: `${ctx.entry.id}: no playable stream found` };
}
