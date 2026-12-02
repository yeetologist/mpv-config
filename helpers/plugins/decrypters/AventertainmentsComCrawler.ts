/**
 * AventertainmentsComCrawler decrypter (aventertainments.com). Port of JDownloader's
 * decrypter/AventertainmentsComCrawler.java: exactly one stream is taken (first JS src:"...m3u8", else first
 * <source src=".../*.m3u8">), otherwise the official newdlsample .mp4 samples. DRM streams are reported offline.
 */
// JD-SYNC: decrypter/AventertainmentsComCrawler.java:59-101, 117-118, 130-131, 200-225

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const STREAM_JS_RE = /src[\t\n\r ]*?:[\t\n\r ]*?"(http[^"]*?\.m3u8[^"]*?)"/i;
const STREAM_SOURCE_RE = /<source src="(https:\/\/[^"]+\.m3u8)"/i;
const SAMPLE_RE = /(https?:\/\/(?:www\.)?aventertainments\.com\/newdlsample\.aspx[^<>"']+\.mp4)/gi;
const DIRECT_MEDIA_RE = /\.(?:m3u8|mp4)(?:[?#]|$)/i;

export function extractAventertainmentsStream(html: string): string | undefined {
    return (STREAM_JS_RE.exec(html) ?? STREAM_SOURCE_RE.exec(html))?.[1];
}

export function extractAventertainmentsSamples(html: string): string[] {
    return [...html.matchAll(SAMPLE_RE)].map((m) => m[1]);
}

export function aventertainmentsTitle(html: string): string | undefined {
    const part1 = /class="top-title">Item #:([^<>"]+)<\/div>/i.exec(html)?.[1];
    const part2 = /<h2>([^<>"]+)(?:&nbsp;)?</i.exec(html)?.[1];
    let title = part1 && part2 ? `${part1.trim()} - ${part2.trim()}` : /<title>([^<>"]+)<\/title>/i.exec(html)?.[1];
    if (!title) return undefined;
    const rubbish = /(?:\s*? \|)?\s*?AVEntertainments?(?:\s*:.+|\.com)/i.exec(title)?.[0];
    if (rubbish) title = title.replace(rubbish, '');
    return unescapeHtml(title).trim();
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    if (DIRECT_MEDIA_RE.test(ctx.url)) return { success: true, items: [{ url: ctx.url }] };
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'AventertainmentsComCrawler: not found (HTTP 404)' };
    if (resp.url.includes('/login.aspx')) {
        return { success: false, error: 'AventertainmentsComCrawler: account required', auth_required: true };
    }
    if (resp.url.includes('ppv/Streaming.aspx')) {
        return { success: false, error: 'AventertainmentsComCrawler: DRM protected content is not supported' };
    }
    const html = await resp.text();
    const title = aventertainmentsTitle(html);
    const referer = resp.url || ctx.url;
    const stream = extractAventertainmentsStream(html);
    if (stream) {
        return { success: true, title, items: [{ url: stream, name: `${title ?? 'video'}.mp4`, referer }] };
    }
    const samples = extractAventertainmentsSamples(html);
    if (samples.length > 0) {
        return { success: true, title, items: samples.map((url) => ({ url, referer })) };
    }
    return { success: false, error: 'AventertainmentsComCrawler: no video found' };
}
