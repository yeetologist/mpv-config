/**
 * MixdropCo resolver (37 domains: mixdrop.*, mxdrop.*, m1xdrop.*).
 * Port of JDownloader's hoster/MixdropCo.java:249-337:
 * 2025-08-14: `/e/` links no longer exist (replaced by `/emb/`), downloads use `/f/<id>`:
 * 1. GET `/f/<id>` (+ optional `?download` continue step) -> csrf meta
 * 2. POST `a=genticket&csrf=<token>` (invisible captcha token when available)
 * 3. `{"url": ...}` = direct link, captcha / not-found messages mapped to errors
 */
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { unpackAllPackers } from '../../lib/unpack.ts';

export function extractMixdropEmbedUrl(html: string, baseUrl: string): string | null {
    const corpus = [html, ...unpackAllPackers(html)].join('\n');
    for (const re of [/MDCore\.wurl\s*=\s*["']([^"']+)["']/i, /wurl\s*=\s*["']((?:https?:)?\/\/[^"']+)["']/i]) {
        const m = re.exec(corpus);
        if (m) {
            try {
                const raw = m[1].startsWith('//') ? `https:${m[1]}` : m[1];
                return new URL(raw, baseUrl).toString();
            } catch {
                // continue
            }
        }
    }
    return null;
}

/** JD-SYNC: hoster/MixdropCo.java:302-320 - genticket JSON result. */
export function parseMixdropTicket(json: {
    url?: string;
    msg?: string;
}): { kind: 'url'; url: string } | { kind: 'captcha' } | { kind: 'offline' } | { kind: 'error'; message: string } {
    if (json.url) return { kind: 'url', url: json.url };
    const msg = json.msg ?? '';
    if (/failed captcha verification/i.test(msg)) return { kind: 'captcha' };
    if (/file not found/i.test(msg)) return { kind: 'offline' };
    return { kind: 'error', message: msg || 'unknown genticket error' };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const idM = /\/(?:f|e|emb)\/([a-z0-9]+)/i.exec(ctx.url);
    if (!idM) {
        return { success: false, error: 'MixdropCo: unable to extract file ID' };
    }
    const origin = new URL(ctx.url).origin;
    const fileUrl = `${origin}/f/${idM[1]}`;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: `${origin}/`,
    };

    const resp = await fetchWithTimeout(fileUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'MixdropCo: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `MixdropCo: HTTP ${resp.status}` };
    }

    let pageUrl = resp.url || fileUrl;
    let html = await resp.text();
    if (/WE ARE SORRY|can't find the file|illustration-notfound/i.test(html)) {
        return { success: false, error: 'MixdropCo: file deleted or not found' };
    }
    const title = extractPageTitle(html)?.replace(/\s*-\s*MixDrop\s*$/i, '');

    const continueM = /((?:\/\/[^/]+\/f\/[a-z0-9]+)?\?download)/i.exec(html);
    if (continueM) {
        const continueUrl = continueM[1].startsWith('//')
            ? `https:${continueM[1]}`
            : new URL(continueM[1], pageUrl).toString();
        const contResp = await fetchWithTimeout(continueUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (contResp.ok) {
            pageUrl = contResp.url || continueUrl;
            html = await contResp.text();
        }
    }

    const csrf = /name="csrf"\s+content="([^"]+)"/i.exec(html)?.[1] ?? '';
    const ticketResp = await fetchWithTimeout(pageUrl, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: pageUrl,
        },
        body: new URLSearchParams({ a: 'genticket', csrf }).toString(),
        timeoutMs: 15000,
    });
    if (ticketResp.ok) {
        try {
            const ticket = parseMixdropTicket((await ticketResp.json()) as { url?: string; msg?: string });
            if (ticket.kind === 'url') {
                return {
                    success: true,
                    url: ticket.url,
                    name: title,
                    referer: pageUrl,
                    headers: { Referer: pageUrl },
                };
            }
            if (ticket.kind === 'captcha' || hasCaptchaChallenge(html)) {
                return { success: false, error: 'MixdropCo: captcha required', captcha_required: true };
            }
            if (ticket.kind === 'offline') {
                return { success: false, error: 'MixdropCo: file deleted or not found' };
            }
        } catch {
            // not JSON -> fall through to embedded media extraction
        }
    }

    const wurl = extractMixdropEmbedUrl(html, pageUrl);
    if (wurl) {
        return { success: true, url: wurl, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
    }
    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }
    return { success: false, error: 'MixdropCo: genticket did not return a download URL' };
}
