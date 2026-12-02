/**
 * XFileSharingProBasic engine (~301 video & file hosters).
 * Port of JDownloader's XFileSharingProBasic.java:
 * 1. Embed/video mode: normalizes to /embed-<fuid>.html when flagged or iframe present,
 *    unpacks Dean Edwards JS and extracts JWPlayer/Video.js/HTML5 MP4/HLS sources.
 * 2. Classic XFS form flow: op=download1 -> captcha check -> short wait (<=15s) ->
 *    op=download2 -> direct download link or Location redirect.
 */
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import { getPluginSpec, matchesOfflineSpec } from '../lib/spec_loader.ts';
import { extractMediaCandidates, extractPageTitle, hasCaptchaChallenge, looksOffline } from './generic_media.ts';

export function extractXfsFuid(rawUrl: string): string | null {
    try {
        const u = new URL(rawUrl);
        const p = u.pathname;
        const m =
            /^\/(?:embed-|e\/|d\/|v\/|f\/|video\/|watch\/)?([a-z0-9]{12})(?:[./_-]|$)/i.exec(p) ??
            /^\/([a-z0-9]{12})(?:\.html)?$/i.exec(p);
        return m ? m[1] : null;
    } catch {
        return null;
    }
}

export interface ParsedHtmlForm {
    action: string;
    fields: Record<string, string>;
}

export function parseXfsForm(html: string, opValue: string): ParsedHtmlForm | null {
    for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const attrs = fm[1];
        const body = fm[2];
        const fields: Record<string, string> = {};
        for (const inp of body.matchAll(/<input\b([^>]*)>/gi)) {
            const a = inp[1];
            const nameM = /\bname=["']([^"']+)["']/i.exec(a);
            if (!nameM) continue;
            const valM = /\bvalue=["']([^"']*)["']/i.exec(a);
            fields[nameM[1]] = valM ? unescapeHtml(valM[1]) : '';
        }
        if (fields.op === opValue || (!opValue && (fields.op === 'download1' || fields.op === 'download2'))) {
            const actionM = /\baction=["']([^"']*)["']/i.exec(attrs);
            return { action: actionM ? unescapeHtml(actionM[1]) : '', fields };
        }
    }
    return null;
}

export function extractXfsDirectLink(html: string, baseUrl: string): string | null {
    for (const re of [
        /<a[^>]+id=["'](?:direct_link|downloadbtn|btn_download|download_link)["'][^>]*href=["']([^"']+)["']/i,
        /<a[^>]+href=["'](https?:\/\/[^"']+\/d\/[a-z0-9]+\/[^"']+)["']/i,
        /<a[^>]+class=["'][^"']*(?:btn-download|download-btn|direct_link)[^"']*["'][^>]*href=["']([^"']+)["']/i,
        /href=["'](https?:\/\/[^"']+\.(?:mp4|mkv|avi|webm|m3u8|flv|mov|mp3|flac)(?:\?[^"']*)?)["']/i,
    ]) {
        const m = re.exec(html);
        if (m) {
            try {
                return new URL(unescapeHtml(m[1]), baseUrl).toString();
            } catch {
                // continue
            }
        }
    }
    return null;
}

export function parseXfsCountdown(html: string): number {
    for (const re of [
        /id=["']countdown["'][^>]*>[\s\S]{0,60}?<span[^>]*>(\d+)<\/span>/i,
        /var\s+(?:count|countdown|timeleft|seconds)\s*=\s*(\d+)/i,
        /Please\s+wait\s+<span[^>]*>(\d+)<\/span>\s*sec/i,
    ]) {
        const m = re.exec(html);
        if (m) return Number.parseInt(m[1], 10);
    }
    return 0;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const baseHeaders: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
    };

    const fuid = extractXfsFuid(ctx.url);
    const spec = getPluginSpec('hoster', ctx.entry.id);
    const offlineResult: HosterResult = {
        success: false,
        error: `${ctx.entry.id}: file offline or deleted`,
    };
    const isVideoFlag = Boolean(
        ctx.entry.flags?.isVideohosterEmbed ||
            ctx.entry.flags?.isVideohoster_enforce_video_filename ||
            ctx.entry.flags?.isVideohosterEmbedHTML,
    );

    const origin = (() => {
        try {
            return new URL(ctx.url).origin;
        } catch {
            return `https://${ctx.host}`;
        }
    })();

    // 1. Try embed page directly first when flagged as video hoster and URL isn't already /embed-
    if (isVideoFlag && fuid && !/\/embed-/i.test(ctx.url)) {
        const embedUrl = `${origin}/embed-${fuid}.html`;
        try {
            const eResp = await fetchWithTimeout(embedUrl, {
                jar: ctx.jar,
                headers: { ...baseHeaders, Referer: ctx.url },
                timeoutMs: 12000,
            });
            if (eResp.ok) {
                const eHtml = await eResp.text();
                if (matchesOfflineSpec(eHtml, spec.offlineRegexes)) return offlineResult;
                const cands = extractMediaCandidates(eHtml, eResp.url || embedUrl);
                if (cands.length > 0) {
                    return {
                        success: true,
                        url: cands[0].url,
                        name: extractPageTitle(eHtml),
                        referer: eResp.url || embedUrl,
                    };
                }
            }
        } catch {
            // Fall through to main URL
        }
    }

    // 2. Fetch main URL
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers: baseHeaders, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: file not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    let pageUrl = resp.url || ctx.url;
    let html = await resp.text();
    if (matchesOfflineSpec(html, spec.offlineRegexes)) return offlineResult;
    const title = extractPageTitle(html);

    // 2a. Check direct video/packed-JS media candidates
    const directMedia = extractMediaCandidates(html, pageUrl);
    if (directMedia.length > 0) {
        return {
            success: true,
            url: directMedia[0].url,
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
        };
    }

    // 2b. Check for embedded /embed-<id> iframe
    const embedIframe = /<iframe[^>]+src=["']([^"']*\/embed-[a-z0-9]+[^"']*)["']/i.exec(html);
    if (embedIframe) {
        try {
            const eUrl = new URL(unescapeHtml(embedIframe[1]), pageUrl).toString();
            const eResp = await fetchWithTimeout(eUrl, {
                jar: ctx.jar,
                headers: { ...baseHeaders, Referer: pageUrl },
                timeoutMs: 12000,
            });
            if (eResp.ok) {
                const eHtml = await eResp.text();
                const eCands = extractMediaCandidates(eHtml, eResp.url || eUrl);
                if (eCands.length > 0) {
                    return {
                        success: true,
                        url: eCands[0].url,
                        name: title || extractPageTitle(eHtml),
                        referer: eResp.url || eUrl,
                    };
                }
            }
        } catch {
            // continue to form flow
        }
    }

    // 3. Classic XFS form submit: op=download1 -> op=download2
    const dl1 = parseXfsForm(html, 'download1');
    if (dl1) {
        const postUrl = dl1.action ? new URL(dl1.action, pageUrl).toString() : pageUrl;
        const postResp = await fetchWithTimeout(postUrl, {
            method: 'POST',
            jar: ctx.jar,
            headers: {
                ...baseHeaders,
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: pageUrl,
            },
            body: new URLSearchParams(dl1.fields).toString(),
            timeoutMs: 15000,
        });
        pageUrl = postResp.url || postUrl;
        html = await postResp.text();
    }

    const dl2 = parseXfsForm(html, 'download2');
    if (dl2) {
        if (hasCaptchaChallenge(html)) {
            return {
                success: false,
                error: `${ctx.entry.id}: free download requires captcha (use AllDebrid or cookies)`,
                captcha_required: true,
            };
        }
        const waitSec = parseXfsCountdown(html);
        if (waitSec > 15) {
            return {
                success: false,
                error: `${ctx.entry.id}: host enforces ${waitSec}s wait (>15s cap); use AllDebrid`,
            };
        }
        if (waitSec > 0) {
            await Bun.sleep(waitSec * 1000);
        }
        const postUrl = dl2.action ? new URL(dl2.action, pageUrl).toString() : pageUrl;
        const postResp = await fetchWithTimeout(postUrl, {
            method: 'POST',
            jar: ctx.jar,
            redirect: 'manual',
            headers: {
                ...baseHeaders,
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: pageUrl,
            },
            body: new URLSearchParams(dl2.fields).toString(),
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
        pageUrl = postResp.url || postUrl;
        html = await postResp.text();
    }

    // 4. Final extraction after form steps
    const afterMedia = extractMediaCandidates(html, pageUrl);
    if (afterMedia.length > 0) {
        return { success: true, url: afterMedia[0].url, name: title, referer: pageUrl };
    }
    const directLink = extractXfsDirectLink(html, pageUrl);
    if (directLink) {
        return {
            success: true,
            url: directLink,
            name: title,
            referer: pageUrl,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader(), Referer: pageUrl } : { Referer: pageUrl },
        };
    }

    if (hasCaptchaChallenge(html)) {
        return { success: false, error: `${ctx.entry.id}: captcha required`, captcha_required: true };
    }
    if (looksOffline(html)) {
        return { success: false, error: `${ctx.entry.id}: file offline or deleted` };
    }
    if (/premium\s+only|upgrade\s+to\s+premium|requires\s+premium/i.test(html)) {
        return { success: false, error: `${ctx.entry.id}: premium account required`, auth_required: true };
    }

    return { success: false, error: `${ctx.entry.id}: unable to extract XFS stream/download URL` };
}
