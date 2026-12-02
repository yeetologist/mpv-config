/**
 * VinovoTo resolver (vinovo.to, vinovo.si).
 * Port of JDownloader's hoster/VinovoTo.java:138-217 (`doFree` anonymous stream path).
 * The file page exposes a `token` meta tag and a `data-base` CDN origin; JD POSTs
 * `/api/file/url/<fuid>` with that token to obtain a streaming token and plays
 * `<cdn>/stream/<streaming token>`. Falls back to the shared XFS engine otherwise.
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const OFFLINE_RE = />\s*Video not found/i;

export interface VinovoConfig {
    token?: string;
    cdn?: string;
}

/** JD-SYNC hoster/VinovoTo.java:148-152,217-219 - page token + `data-base` CDN origin. */
export function extractVinovoConfig(html: string): VinovoConfig {
    return {
        token: /name="token"\s+content="([a-f0-9]{32})"/i.exec(html)?.[1],
        cdn: /data-base="(http[^"]+)"/i.exec(html)?.[1],
    };
}

/** JD-SYNC hoster/VinovoTo.java:224-235 - fuid of /d/ or /e/ links (12+ alphanumeric). */
export function extractVinovoFuid(url: string): string | null {
    try {
        return /\/(?:d|e)\/([a-z0-9]{12,})/i.exec(new URL(url).pathname)?.[1] ?? null;
    } catch {
        return null;
    }
}

/** JD-SYNC hoster/VinovoTo.java:212 - `<cdn>/stream/<streaming token>`. */
export function buildVinovoStreamUrl(cdn: string, streamingToken: string): string {
    return `${cdn.replace(/\/$/, '')}/stream/${streamingToken}`;
}

async function fetchHtml(
    ctx: PluginContext,
    url: string,
    referer?: string,
): Promise<{ pageUrl: string; html: string } | null> {
    const resp = await fetchWithTimeout(url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, ...(referer ? { Referer: referer } : {}) },
        timeoutMs: 15000,
    });
    if (!resp.ok) return null;
    return { pageUrl: resp.url || url, html: await resp.text() };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const origin = new URL(ctx.url).origin;
    const fuid = extractVinovoFuid(ctx.url);
    if (!fuid) return resolveXfs(ctx);

    try {
        let page = await fetchHtml(ctx, ctx.url);
        if (!page) return resolveXfs(ctx);
        if (OFFLINE_RE.test(page.html)) {
            return { success: false, error: `${ctx.entry.id}: video offline or deleted` };
        }
        let config = extractVinovoConfig(page.html);
        if (!config.token && !/\/e\//i.test(ctx.url)) {
            const embed = await fetchHtml(ctx, `${origin}/e/${fuid}`);
            if (embed) {
                page = embed;
                config = extractVinovoConfig(embed.html);
            }
        }
        if (!config.token) return resolveXfs(ctx);

        const apiResp = await fetchWithTimeout(`${origin}/api/file/url/${fuid}`, {
            method: 'POST',
            jar: ctx.jar,
            headers: {
                'User-Agent': DEFAULT_USER_AGENT,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                Origin: origin,
                Referer: `${origin}/e/${fuid}`,
                'X-Requested-With': 'XMLHttpRequest',
            },
            body: `recaptcha=&token=${encodeURIComponent(config.token)}`,
            timeoutMs: 15000,
        });
        if (!apiResp.ok) return resolveXfs(ctx);
        const payload = JSON.parse(await apiResp.text()) as { status?: string; token?: string; message?: string };
        if (payload.status?.toLowerCase() !== 'ok' || !payload.token) {
            return { success: false, error: `${ctx.entry.id}: ${payload.message || 'stream token request failed'}` };
        }

        let cdn = config.cdn;
        if (!cdn) {
            const embed = await fetchHtml(ctx, `${origin}/e/${fuid}`);
            if (embed) cdn = extractVinovoConfig(embed.html).cdn;
        }
        if (!cdn) return resolveXfs(ctx);

        return {
            success: true,
            url: buildVinovoStreamUrl(cdn, payload.token),
            name: extractPageTitle(page.html),
            referer: page.pageUrl,
            headers: { Referer: page.pageUrl },
        };
    } catch {
        return resolveXfs(ctx);
    }
}
