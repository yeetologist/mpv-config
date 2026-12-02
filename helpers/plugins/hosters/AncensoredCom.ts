/**
 * AncensoredCom resolver (ancensored.com). Port of JDownloader's hoster/AncensoredCom.java handleFree:
 * clip page -> player.php?file= link or <source> -> optional POST /video/get-link {hash} -> JSON "src" overrides it.
 */
// JD-SYNC: hoster/AncensoredCom.java:101-127, 128-135

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const PLAYER_RE = /"([a-z0-9\-_]+\.php\?file=[^<>"]*?)"/i;
const SOURCE_RE = /<source type=("|'|)\S+\1\s+src=("|'|)(.*?)\2/i;
const HASH_RE = /data:\s*\{hash:\s*'([a-f0-9]+)'\}/i;

export function parseAncensoredPage(html: string): { dllink?: string; hash?: string } {
    const raw = PLAYER_RE.exec(html)?.[1] ?? SOURCE_RE.exec(html)?.[3];
    return { dllink: raw ? unescapeHtml(raw) : undefined, hash: HASH_RE.exec(html)?.[1] };
}

export function extractAncensoredSrc(json: string): string | undefined {
    return /"src"\s*:\s*"([^"]+)"/.exec(json)?.[1]?.replace(/\\\//g, '/');
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!page.ok || !page.url.includes('/clip/')) {
        return { success: false, error: 'AncensoredCom: video not found' };
    }
    const pageUrl = page.url;
    const parsed = parseAncensoredPage(await page.text());
    let dllink = parsed.dllink;
    if (!dllink) return { success: false, error: 'AncensoredCom: stream link not found' };

    if (parsed.hash) {
        const origin = new URL(pageUrl).origin;
        const linkResp = await fetchWithTimeout(`${origin}/video/get-link`, {
            jar: ctx.jar,
            method: 'POST',
            body: `hash=${encodeURIComponent(parsed.hash)}`,
            headers: {
                ...headers,
                Accept: 'application/json, text/javascript, */*; q=0.01',
                'X-Requested-With': 'XMLHttpRequest',
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            },
            timeoutMs: 15000,
        });
        dllink = extractAncensoredSrc(await linkResp.text()) ?? dllink;
    }
    return { success: true, url: new URL(dllink, pageUrl).toString(), referer: pageUrl, headers: { Referer: pageUrl } };
}
