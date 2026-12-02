/**
 * VixeoIo resolver (vixeo.io).
 * Port of JDownloader's hoster/VixeoIo.java:157-221: the `data-config` attribute of the
 * streamsonic player root is a base64 JSON; its `source` field is a hex string split by
 * "|" that decodes (and reverses) to the stream URL.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const ORIGIN = 'https://vixeo.io';

export interface VixeoConfig {
    title?: string;
    source?: string;
    isMp4: boolean;
}

export function extractVixeoFid(url: string): string | null {
    return /\/(?:e|v)\/([A-Za-z0-9]{12})/.exec(url)?.[1] ?? null;
}

/** JD-SYNC: VixeoIo.java:156-170 parsePlayerConfig */
export function parseVixeoConfig(html: string): VixeoConfig | null {
    const b64 = /id="streamsonic-player-root"[^>]*data-config="([A-Za-z0-9+/=]+)"/.exec(html)?.[1];
    if (!b64) return null;
    try {
        const parsed = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as {
            title?: unknown;
            source?: unknown;
            isMp4?: unknown;
        };
        return {
            title: typeof parsed.title === 'string' ? parsed.title.trim() : undefined,
            source: typeof parsed.source === 'string' ? parsed.source : undefined,
            isMp4: parsed.isMp4 === true,
        };
    } catch {
        return null;
    }
}

/** JD-SYNC: VixeoIo.java:176-189 decodeSource */
export function decodeVixeoSource(source: string): string | null {
    const hex = source.replace(/\|/g, '');
    if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
    let ascii = '';
    for (let i = 0; i < hex.length; i += 2) {
        ascii += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16));
    }
    const url = Array.from(ascii).reverse().join('');
    return /^https?:\/\//i.test(url) ? url : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVixeoFid(ctx.url);
    if (!fid) return { success: false, error: 'VixeoIo: video id not found in URL' };

    const embedUrl = `${ORIGIN}/e/${fid}`;
    const page = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (page.status === 404) return { success: false, error: 'VixeoIo: video not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `VixeoIo: HTTP ${page.status}` };

    const html = await page.text();
    const config = parseVixeoConfig(html);
    if (!config) return { success: false, error: 'VixeoIo: player config not found (offline or broken)' };

    const url = config.source ? decodeVixeoSource(config.source) : null;
    if (!url) return { success: false, error: 'VixeoIo: failed to decode stream URL' };

    return { success: true, url, name: config.title, referer: embedUrl, headers: { Referer: embedUrl } };
}
