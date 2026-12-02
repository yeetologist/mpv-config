/**
 * UnknownPornScript5 resolver (boyfriendtv, ashemaletube, pornoxo, worldsex, bigcamtube). Port of JDownloader's
 * hoster/UnknownPornScript5.java free path (no account): JW Player scripts are searched for a file / videoFile /
 * hlsAuto / sources entry, best quality wins, .mpd and .vtt are skipped; then <source>/<video> tags. An HLS master
 * is reduced to its best-bandwidth variant.
 */
// JD-SYNC: hoster/UnknownPornScript5.java:187-436

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../hls_master.ts';
import { parseLooseJson } from '../loose_json.ts';

/** JD inValidateDllink() plus the backslash strip JD applies to file: values. */
function usable(url: string | undefined): string | undefined {
    return url && !url.endsWith('.vtt') ? url.replace(/\\/g, '') : undefined;
}

function pickBestJsonSource(list: string): string | undefined {
    const items = parseLooseJson(list);
    if (!Array.isArray(items)) return undefined;
    const onlyOne = items.length === 1;
    let best: string | undefined;
    let bestQuality = -1;
    for (const item of items as unknown[]) {
        if (typeof item === 'string' && onlyOne && item.startsWith('http')) return item;
        if (typeof item !== 'object' || item === null) continue;
        const entry = item as Record<string, unknown>;
        const key = ['file', 'src'].find((k) => k in entry);
        const src = key ? entry[key] : undefined;
        if (typeof src !== 'string' || src === '' || src.includes('.mpd')) continue;
        let quality = 0;
        for (const k of ['desc', 'label', 'res']) {
            const v = entry[k];
            if (typeof v === 'number') quality = v;
            else if (typeof v === 'string') quality = Number(/(\d+)p?$/.exec(v)?.[1] ?? 0);
            if (quality > 0) break;
        }
        if (quality > bestQuality) {
            bestQuality = quality;
            best = src;
        }
    }
    return usable(best);
}

/** JD searchDllinkInsideJWPLAYERSource(): first usable hit in JD's source order. */
export function pickJwPlayerSource(script: string): string | undefined {
    const direct = [
        /('|")file\1:\s*('|")(http.*?)\2/.exec(script)?.[3],
        /file[\t\n\r ]*?:[\t\n\r ]*?('|")(http.*?)\1/.exec(script)?.[2],
        /var videoFile="(http[^<>"]*?)\/?";/.exec(script)?.[1],
    ];
    for (const candidate of direct) {
        const url = usable(candidate);
        if (url) return url;
    }
    const map = /sources\s*(?::|=)\s*"?\s*(\{[^}]+\})/.exec(script)?.[1];
    if (map) {
        const hls = (parseLooseJson(map) as { hlsAuto?: unknown } | undefined)?.hlsAuto;
        const url = typeof hls === 'string' ? usable(hls) : undefined;
        if (url) return url;
    }
    const list = /sources\s*(?::|=)\s*"?\s*(\[[^\]]+\])/.exec(script)?.[1];
    return list ? pickBestJsonSource(list) : undefined;
}

/** JD getDllink(): first script with a JW Player source, then every <source>/<video> src. */
export function pickUnknownPornScript5Sources(html: string, pageUrl: string): string[] {
    const out: string[] = [];
    const add = (raw: string | undefined) => {
        if (!raw) return;
        try {
            const abs = new URL(unescapeHtml(raw), pageUrl).toString();
            if (!out.includes(abs)) out.push(abs);
        } catch {
            // ignore malformed URL
        }
    };
    for (const m of html.matchAll(/<script[^>]*?>([\s\S]*?)<\/script>/gi)) {
        const found = pickJwPlayerSource(m[1]);
        if (found) {
            add(found);
            break;
        }
    }
    for (const m of html.matchAll(/<(?:source|video)[^<>]*? src=(?:'|")([^<>'"]+)(?:'|")/gi)) add(m[1]);
    return out;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    ctx.jar.set('age_verification', '1');
    ctx.jar.set('wspop', '1');
    const isBigcam = ctx.host.includes('bigcamtube.com');
    if (isBigcam) ctx.jar.set('age_verify', '1');

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404 || resp.status === 410) {
        return { success: false, error: 'UnknownPornScript5: video not found' };
    }
    if (!resp.ok && !(isBigcam && resp.status === 500)) {
        return { success: false, error: `UnknownPornScript5: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>Sorry, we couldn't find/i.test(html)) return { success: false, error: 'UnknownPornScript5: video not found' };
    if (/>\s*To watch this video please/i.test(html)) {
        return { success: false, error: 'UnknownPornScript5: account required', auth_required: true };
    }

    for (const src of pickUnknownPornScript5Sources(html, pageUrl)) {
        if (!/media=hls|\.m3u8/i.test(src)) {
            return { success: true, url: src, referer: pageUrl, headers: { Referer: pageUrl } };
        }
        const master = await fetchWithTimeout(src, {
            jar: ctx.jar,
            headers: { ...headers, Referer: pageUrl },
            timeoutMs: 15000,
        });
        if (!master.ok) continue;
        const variant = pickBestHlsVariant(parseHlsMaster(await master.text(), master.url || src));
        return { success: true, url: variant?.url ?? src, referer: pageUrl, headers: { Referer: pageUrl } };
    }
    return { success: false, error: 'UnknownPornScript5: no playable source found' };
}
