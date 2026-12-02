/**
 * VoeSx resolver (VOE multi-domain video hoster).
 * Port of JDownloader's hoster/VoeSx.java:
 * 1. Embed URLs (`/e/`, `/embed-`) are fetched via `<origin>/e/<fuid>` (JD:380-410)
 * 2. Stream sources: `mp4:` / `hls:` JSON, `/engine/hls`, base64 `'hls': 'aHR0...'` and
 *    obfuscated `wc0` / `ey...` / hex-named base64 payloads (JD:255-323)
 * 3. Falls back to XFS engine
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC: hoster/VoeSx.java:98-106 - fuid from `/e/`, `/embed-` or bare 12-char path. */
export function extractVoeFuid(rawUrl: string): string | null {
    try {
        const path = new URL(rawUrl).pathname;
        return /(?:embed-|\/e\/|\/)([a-z0-9]{12})(?:[./_-]|$)/i.exec(path)?.[1] ?? null;
    } catch {
        return null;
    }
}

/** JD-SYNC: hoster/VoeSx.java:247-251 - `file` wins over `source`. */
function pickVoeJsonUrl(value: unknown): string | null {
    if (!value || typeof value !== 'object') return null;
    const record = value as { file?: unknown; source?: unknown };
    for (const candidate of [record.file, record.source]) {
        if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate;
    }
    return null;
}

/** JD-SYNC: hoster/VoeSx.java:286-319 - decode base64, undo reversed payload, then URL or JSON. */
function decodeVoeBase64Payload(raw: string): string | null {
    try {
        let input = Buffer.from(unescapeHtml(raw), 'base64').toString('utf8');
        if (input.startsWith('}')) input = [...input].reverse().join('');
        if (/^https?:\/\//i.test(input)) return input;
        return pickVoeJsonUrl(JSON.parse(input));
    } catch {
        return null;
    }
}

/** JD-SYNC: hoster/VoeSx.java:255-323 - ordered videohost source extraction. */
export function extractVoeStreamFromHtml(html: string): string | null {
    // 1. mp4 / hls object entries with a plain http(s) URL
    for (const key of ['mp4', 'hls']) {
        const m = new RegExp(`['"]${key}['"]\\s*:\\s*['"](https?://[^'"]+)`, 'i').exec(html);
        if (m) return m[1];
    }
    // 2. `/engine/hls...` master playlist URL
    const engineHls = /"(https?:\/\/[^/]+\/engine\/hls[^"]+)"/i.exec(html);
    if (engineHls) return engineHls[1];

    // 3. `'hls': 'aHR0...'` base64
    const hlsB64 = /['"]hls['"]\s*:\s*['"](aHR0[^'"]+)['"]/i.exec(html);
    if (hlsB64) {
        const decoded = decodeVoeBase64Payload(hlsB64[1]);
        if (decoded) return decoded;
    }

    // 4. Obfuscated payload: `var wc0 = '<b64>'`, `var x = 'ey...'`, `var <hex> = '<b64>'`
    const altB64 =
        /(?:var|let|const)\s*wc0\s*=\s*'([^']+)'/i.exec(html) ??
        /(?:var|let|const)\s*[^=\s]+\s*=\s*'(ey[^']+)'/i.exec(html) ??
        /(?:var|let|const)\s*[a-f0-9]+\s*=\s*'([^']+)'/i.exec(html);
    if (altB64) {
        const decoded = decodeVoeBase64Payload(altB64[1]);
        if (decoded) return decoded;
    }

    // 5. Last-resort `'hls': '<encoded>'` without a scheme
    const hlsRelative = /['"]hls['"]\s*:\s*['"]([^'"]+)['"]/i.exec(html);
    if (hlsRelative) {
        const decoded = decodeVoeBase64Payload(hlsRelative[1]);
        if (decoded) return decoded;
    }
    return null;
}

/** Kept for existing callers/tests: VOE HLS/base64 stream extraction. */
export function extractVoeHlsFromHtml(html: string): string | null {
    return extractVoeStreamFromHtml(html);
}

/** JD-SYNC: hoster/VoeSx.java:415-432 - `- VOE | Content Delivery Network (CDN) & Video Cloud` suffix removal. */
export function cleanVoeTitle(title: string): string {
    return title.replace(/\s*-\s*VOE\s*\|\s*Content\s*Delivery\s*Network\s*\(CDN\)\s*&\s*Video\s*Cloud/i, '').trim();
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const origin = new URL(ctx.url).origin;
    let targetUrl = ctx.url;

    // JD fetches embed URLs via `<main>/e/<fuid>` instead of whatever path was added.
    const fuid = extractVoeFuid(ctx.url);
    if (fuid && /(?:\/e\/|embed-)/i.test(new URL(ctx.url).pathname)) {
        targetUrl = `${origin}/e/${fuid}`;
    }

    for (let hop = 0; hop < 3; hop++) {
        const resp = await fetchWithTimeout(targetUrl, {
            jar: ctx.jar,
            headers: { ...headers, Referer: `${origin}/` },
            timeoutMs: 15000,
        });
        if (resp.status === 404) {
            return { success: false, error: 'VoeSx: video not found (HTTP 404)' };
        }
        if (!resp.ok) break;
        const pageUrl = resp.url || targetUrl;
        const html = await resp.text();

        // VOE often uses a lightweight JS redirect to its rotating mirror domain
        const jsRedir = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/.exec(html);
        if (jsRedir && jsRedir[1] !== pageUrl && html.length < 4000) {
            targetUrl = jsRedir[1];
            continue;
        }

        const rawTitle = extractPageTitle(html);
        const title = rawTitle ? cleanVoeTitle(rawTitle) : undefined;
        const voeStream = extractVoeStreamFromHtml(html);
        if (voeStream) {
            return { success: true, url: voeStream, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
        }
        const cands = extractMediaCandidates(html, pageUrl);
        if (cands.length > 0) {
            return { success: true, url: cands[0].url, name: title, referer: pageUrl };
        }
        break;
    }

    return resolveXfs(ctx);
}
