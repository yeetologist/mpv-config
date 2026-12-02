/**
 * PorndigCom resolver (porndig.com, no account). Port of JDownloader's hoster/PorndigCom.java:
 * 1. official /download/ links: the largest file wins (BEST is JD's default quality),
 * 2. else the embedded player's "sources" JSON: the highest res wins,
 * 3. else the player's <source> tags by label; an HLS-only player falls back to its best variant.
 */
// JD-SYNC: hoster/PorndigCom.java:94-225

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../hls_master.ts';

const SIZE_UNITS: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };

function parseSize(s: string): number {
    const m = /([\d.]+)\s*([A-Za-z]+)/.exec(s);
    return m ? Number(m[1]) * (SIZE_UNITS[m[2].toUpperCase()] ?? 1) : 0;
}

export function pickOfficialDownload(html: string): { url: string; size: number } | undefined {
    let best: { url: string; size: number } | undefined;
    for (const block of html.match(/<a href="[^"]+\/download\/[^"]+"[^>]*><span class="link_name">.*?<\/a>/g) ?? []) {
        const url = /"(https?:\/\/[^/]+\/download\/[^"]+)"/.exec(block)?.[1];
        const quality = /class="link_name">\s*([A-Za-z0-9 ]+)/.exec(block)?.[1];
        const size = /class="file_size">(\d+ [A-Z]{1,5})<\/span>/.exec(block)?.[1];
        if (!url || !quality || !size) continue;
        const bytes = parseSize(size);
        if (!best || bytes > best.size) best = { url, size: bytes };
    }
    return best;
}

export function pickSourcesJson(raw: string): string | undefined {
    let list: unknown;
    try {
        list = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (!Array.isArray(list)) return undefined;
    let best: string | undefined;
    let bestRes = 0;
    for (const e of list as ({ src?: unknown; res?: unknown; label?: unknown } | null)[]) {
        if (!e || typeof e.src !== 'string' || !e.src || typeof e.label !== 'string' || !e.label) continue;
        const res = Number(e.res ?? 0);
        if (res > bestRes) {
            bestRes = res;
            best = e.src;
        }
    }
    return best;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'PorndigCom: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `PorndigCom: HTTP ${page.status}` };
    const pageUrl = page.url || ctx.url;
    const html = await page.text();
    const name = /\/videos\/\d+\/([a-z0-9-]+)\.html/i.exec(pageUrl)?.[1]?.replace(/-/g, ' ').trim();
    const official = pickOfficialDownload(html);
    if (official) return { success: true, url: official.url, name, referer: pageUrl, headers: { Referer: pageUrl } };

    const embedPath = /<iframe[^<>]*?src="(http[^<>"]+player\/[^<>"]+)"/.exec(html)?.[1];
    if (!embedPath) return { success: false, error: 'PorndigCom: no download or player found' };
    const embedUrl = new URL(unescapeHtml(embedPath), pageUrl).toString();
    const embed = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { ...headers, Referer: pageUrl },
        timeoutMs: 15000,
    });
    if (!embed.ok) return { success: false, error: `PorndigCom: player HTTP ${embed.status}` };
    const embedHtml = await embed.text();
    if (/>\s*This video has been removed/i.test(embedHtml)) {
        return { success: false, error: 'PorndigCom: video removed' };
    }

    let stream: string | undefined;
    const sourcesRaw = /"sources"\s*:\s*(\[.*?\])/.exec(embedHtml)?.[1];
    if (sourcesRaw !== undefined) {
        stream = pickSourcesJson(sourcesRaw);
    } else {
        let bestLabel = 0;
        let hls: string | undefined;
        for (const tag of embedHtml.match(/<source[^>]+>/g) ?? []) {
            const src = /src\s*=\s*('|")(.*?)\1/.exec(tag)?.[2];
            if (src?.includes('.m3u8')) {
                hls = src;
                continue;
            }
            const label = /label\s*=\s*('|")(\d+)p?\1/.exec(tag)?.[2];
            if (!src || !label) return { success: false, error: 'PorndigCom: unknown source label (plugin defect)' };
            if (Number(label) > bestLabel) {
                bestLabel = Number(label);
                stream = src;
            }
        }
        if (!stream && hls) {
            const hlsUrl = new URL(unescapeHtml(hls), embedUrl).toString();
            const master = await fetchWithTimeout(hlsUrl, {
                jar: ctx.jar,
                headers: { ...headers, Referer: embedUrl },
                timeoutMs: 15000,
            });
            if (master.ok) stream = pickBestHlsVariant(parseHlsMaster(await master.text(), hlsUrl))?.url;
        }
    }
    if (!stream) return { success: false, error: 'PorndigCom: no stream found' };
    return {
        success: true,
        url: new URL(unescapeHtml(stream), embedUrl).toString(),
        name,
        referer: embedUrl,
        headers: { Referer: embedUrl },
    };
}
