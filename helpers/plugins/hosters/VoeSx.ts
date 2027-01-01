import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function extractVoeFuid(rawUrl: string): string | null {
    try {
        const path = new URL(rawUrl).pathname;
        return /(?:embed-|\/e\/|\/)([a-z0-9]{12})(?:[./_-]|$)/i.exec(path)?.[1] ?? null;
    } catch {
        return null;
    }
}

function pickVoeJsonUrl(value: unknown): string | null {
    if (!value || typeof value !== 'object') return null;
    const record = schema.read(
        value,
        schema.object({ file: schema.optional(schema.unknown), source: schema.optional(schema.unknown) }),
    );
    for (const candidate of [record.file, record.source]) {
        if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate;
    }
    return null;
}

function decodeVoeBase64Payload(raw: string): string | null {
    try {
        let input = Buffer.from(unescapeHtml(raw), 'base64').toString('utf8');
        if (input.startsWith('}')) input = [...input].reverse().join('');
        if (/^https?:\/\//i.test(input)) return input;
        return pickVoeJsonUrl(schema.parse(input));
    } catch {
        return null;
    }
}

export function extractVoeStreamFromHtml(html: string): string | null {
    for (const key of ['mp4', 'hls']) {
        const m = new RegExp(`['"]${key}['"]\\s*:\\s*['"](https?://[^'"]+)`, 'i').exec(html);
        if (m?.[1]) return m[1];
    }
    const engineHls = /"(https?:\/\/[^/]+\/engine\/hls[^"]+)"/i.exec(html);
    if (engineHls?.[1]) return engineHls[1];

    const hlsB64 = /['"]hls['"]\s*:\s*['"](aHR0[^'"]+)['"]/i.exec(html);
    if (hlsB64) {
        const decoded = decodeVoeBase64Payload(required(hlsB64[1]));
        if (decoded) return decoded;
    }

    const altB64 =
        /(?:var|let|const)\s*wc0\s*=\s*'([^']+)'/i.exec(html) ??
        /(?:var|let|const)\s*[^=\s]+\s*=\s*'(ey[^']+)'/i.exec(html) ??
        /(?:var|let|const)\s*[a-f0-9]+\s*=\s*'([^']+)'/i.exec(html);
    if (altB64) {
        const decoded = decodeVoeBase64Payload(required(altB64[1]));
        if (decoded) return decoded;
    }

    const hlsRelative = /['"]hls['"]\s*:\s*['"]([^'"]+)['"]/i.exec(html);
    if (hlsRelative) {
        const decoded = decodeVoeBase64Payload(required(hlsRelative[1]));
        if (decoded) return decoded;
    }
    return null;
}

export function extractVoeHlsFromHtml(html: string): string | null {
    return extractVoeStreamFromHtml(html);
}

export function cleanVoeTitle(title: string): string {
    return title.replace(/\s*-\s*VOE\s*\|\s*Content\s*Delivery\s*Network\s*\(CDN\)\s*&\s*Video\s*Cloud/i, '').trim();
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const origin = new URL(ctx.url).origin;
    let targetUrl = ctx.url;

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

        const jsRedir = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/.exec(html);
        if (jsRedir && jsRedir[1] !== pageUrl && html.length < 4000) {
            targetUrl = required(jsRedir[1]);
            continue;
        }

        const rawTitle = extractPageTitle(html);
        const title = rawTitle ? cleanVoeTitle(rawTitle) : undefined;
        const voeStream = extractVoeStreamFromHtml(html);
        if (voeStream) {
            return compact({
                success: true,
                url: voeStream,
                name: title,
                referer: pageUrl,
                headers: { Referer: pageUrl },
            });
        }
        const cands = extractMediaCandidates(html, pageUrl);
        if (cands.length > 0) {
            return compact({ success: true, url: required(cands[0]).url, name: title, referer: pageUrl });
        }
        break;
    }

    return resolveXfs(ctx);
}
