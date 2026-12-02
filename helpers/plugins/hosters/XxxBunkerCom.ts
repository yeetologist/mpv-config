/**
 * XxxBunkerCom resolver (xxxbunker.com/<slug>, /embed/<id>, /player/<id>). Port of JDownloader's hoster/XxxBunkerCom.java:
 * an embed URL is replaced by its canonical page, the numeric id on that page selects /player/<id>, and the
 * <source type="video/mp4"> there is the file. The age-gate cookies are sent with the download, as JD does.
 */
// JD-SYNC: hoster/XxxBunkerCom.java:137-226

import { unescapeHtml } from '../../lib/html.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 6.1; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.113 Safari/537.36';
const COOKIES = 'ageconfirm=20150302; autostart=1';
const EMBED_RE = /^https?:\/\/[^/]+\/(?:embed|player)\/\d+/i;

interface Page {
    url: string;
    status: number;
    html: string;
}

export function xxxBunkerPlayerSource(html: string): string | null {
    return /<source src="(https?:\/\/[^"]+)"[^>]*type="video\/mp4"/i.exec(html)?.[1] ?? null;
}

export function xxxBunkerCanonicalUrl(html: string): string | null {
    return /rel="canonical" href="(https?:\/\/[^/]+\/[a-z0-9_-]+)/i.exec(html)?.[1] ?? null;
}

export function xxxBunkerInternalId(html: string, host: string): string | null {
    const esc = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${esc}/(?:embed|player)/(\\d+)`, 'i').exec(html)?.[1] ?? null;
}

async function load(url: string): Promise<Page> {
    const resp = await fetchWithTimeout(url, { headers: { 'User-Agent': USER_AGENT }, timeoutMs: 15000 });
    return { url: resp.url || url, status: resp.status, html: await resp.text() };
}

const isOffline = (p: Page): boolean => p.status === 404 || />\s*VIDEO NOT AVAILABLE/i.test(p.html);

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    let page = await load(ctx.url);
    if (isOffline(page)) return { success: false, error: 'XxxBunkerCom: video offline' };
    if (EMBED_RE.test(page.url)) {
        const canonical = xxxBunkerCanonicalUrl(page.html);
        if (!canonical) return { success: false, error: 'XxxBunkerCom: canonical URL not found' };
        page = await load(canonical);
        if (isOffline(page)) return { success: false, error: 'XxxBunkerCom: video offline' };
    }
    const { origin, hostname } = new URL(page.url);
    const fid = xxxBunkerInternalId(page.html, hostname);
    if (!fid) return { success: false, error: 'XxxBunkerCom: video id not found' };
    const player = await fetchWithTimeout(`${origin}/player/${fid}`, {
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*', Cookie: COOKIES },
        timeoutMs: 15000,
    });
    const url = xxxBunkerPlayerSource(await player.text());
    if (!url) return { success: false, error: 'XxxBunkerCom: no playable stream found' };
    const title = /property="og:title" content="([^<>"]*?)"/i.exec(page.html)?.[1];
    return {
        success: true,
        url,
        name: title ? unescapeHtml(title).trim() : undefined,
        headers: { 'User-Agent': USER_AGENT, Cookie: COOKIES },
    };
}
