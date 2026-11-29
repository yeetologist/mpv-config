/**
 * VoeSx resolver (VOE multi-domain video hoster).
 * Port of JDownloader's hoster/VoeSx.java:
 * 1. Follows JS window.location.href redirects common on VOE mirrors
 * 2. Decodes base64 `'hls': 'aHR0...'` or `wc0` / JSON-encoded sources
 * 3. Falls back to XFS engine
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractVoeHlsFromHtml(html: string): string | null {
    // 1. Direct base64 'hls': 'aHR0...'
    const b64M = /['"]hls['"]\s*:\s*['"](aHR0[^'"]+)['"]/.exec(html);
    if (b64M) {
        try {
            const decoded = Buffer.from(b64M[1], 'base64').toString('utf8');
            if (/^https?:\/\//i.test(decoded)) return decoded;
        } catch {
            // continue
        }
    }
    // 2. wc0 / eyJ JSON base64 payload
    const jsonB64M =
        /(?:var|let|const)\s+wc0\s*=\s*['"]([^'"]+)['"]/.exec(html) ??
        /(?:var|let|const)\s+\w+\s*=\s*['"](eyJ[^'"]+)['"]/.exec(html);
    if (jsonB64M) {
        try {
            const raw = Buffer.from(jsonB64M[1], 'base64').toString('utf8');
            const parsed = JSON.parse(raw) as { hls?: string; file?: string; source?: string };
            const u = parsed.hls || parsed.file || parsed.source;
            if (u && /^https?:\/\//i.test(u)) return u;
        } catch {
            // continue
        }
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    let targetUrl = ctx.url;

    for (let hop = 0; hop < 3; hop++) {
        const resp = await fetchWithTimeout(targetUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
        if (!resp.ok) break;
        const pageUrl = resp.url || targetUrl;
        const html = await resp.text();

        // VOE often uses a lightweight JS redirect to its rotating mirror domain
        const jsRedir = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/.exec(html);
        if (jsRedir && jsRedir[1] !== pageUrl && html.length < 4000) {
            targetUrl = jsRedir[1];
            continue;
        }

        const title = extractPageTitle(html);
        const voeHls = extractVoeHlsFromHtml(html);
        if (voeHls) {
            return { success: true, url: voeHls, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
        }
        const cands = extractMediaCandidates(html, pageUrl);
        if (cands.length > 0) {
            return { success: true, url: cands[0].url, name: title, referer: pageUrl };
        }
        break;
    }

    return resolveXfs(ctx);
}
