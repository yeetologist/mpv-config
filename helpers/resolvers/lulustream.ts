/**
 * LuluStream resolver for mpv - port of JDownloader hoster/LulustreamCom.java.
 *
 * Rewrites input to /d/<id>, unpacks eval(function(p,a,c,k,e,d){...}), and extracts
 * MP4 or AES-128 HLS stream URL. Omits Accept-Language header intentionally because
 * its presence causes the CDN to reject the minted HLS token with HTTP 403.
 */
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

const MAIN_DOMAIN = 'lulustream.com';

// >>> JD-SYNC: lulustream (generated from hoster/LulustreamCom.java; run helpers/jd_sync.ts --apply)
export const SUPPORTED_DOMAINS = new Set([
    'cdn1.site',
    'lulu.st',
    'lulu0.ovh',
    'lulust.com',
    'lulustream.com',
    'luluvdo.com',
    'luluvdoo.com',
    'luluvid.com',
    'luluvido.com',
    'tnmr.org',
]);
export const DEAD_DOMAINS = new Set(['luluvdo.com', 'tnmr.org']);
// <<< JD-SYNC: lulustream

const ID_PATTERNS = [/\/(?:d|e)\/([A-Za-z0-9]+)/, /\/embed[-/]([a-z0-9]{12})/, /\/([a-z0-9]{12})(?:\/[^/]*)?\/?$/];

const STREAM_PATTERNS = [
    /sources\s*:\s*\[\s*\{[^}]*?file\s*:\s*["']([^"']+)["']/gi,
    /file\s*:\s*["'](https?:\/\/[^"']+?\.(?:mp4|flv|m3u8)[^"']*)["']/gi,
];

const OFFLINE_RE =
    />\s*Oops! Page Not Found|>\s*Sorry, the page you're looking for doesn't exist|>\s*File is no longer available|>\s*No such file|>\s*File Not Found/i;

class HttpStatusError extends Error {
    constructor(
        public readonly status: number,
        public readonly statusText: string,
    ) {
        super(`HTTP ${status}: ${statusText}`);
    }
}

async function fetchLulu(
    url: string,
    referer?: string,
    timeoutMs = 20000,
): Promise<{ status: number; body: string; finalUrl: string }> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
    if (referer) headers.Referer = referer;
    const resp = await fetchWithTimeout(url, { headers, timeoutMs });
    if (!resp.ok) throw new HttpStatusError(resp.status, resp.statusText);
    return { status: resp.status, body: await resp.text(), finalUrl: resp.url || url };
}

function httpErrorResult(err: HttpStatusError): ResolverResult {
    if (err.status === 404) return { success: false, error: 'Video not found (HTTP 404)' };
    if (err.status === 403 || err.status === 429) {
        return { success: false, error: `HTTP ${err.status}: host is blocking the resolver (Cloudflare/WAF?)` };
    }
    return { success: false, error: `HTTP Error ${err.status}: ${err.statusText}` };
}

export function unpack(body: string): string[] {
    const marker = 'eval(function(p,a,c,k,e,d)';
    const out: string[] = [];
    let pos = 0;

    while (true) {
        const start = body.indexOf(marker, pos);
        if (start < 0) return out;
        const payloadStart = body.indexOf("}('", start);
        const payloadEnd = body.indexOf("'.split('|')))", payloadStart);
        if (payloadStart < 0 || payloadEnd < 0) return out;
        pos = payloadEnd + 1;

        const slice = body.slice(payloadStart + 2, payloadEnd);
        const match = /^([\s\S]*)',(\d+),(\d+),'([\s\S]*)$/.exec(slice);
        if (!match) continue;
        const packed = match[1];
        const base = Number.parseInt(match[2], 10);
        const words = match[4].split('|');

        out.push(
            packed.replace(/\b[0-9a-z]+\b/g, (raw) => {
                const index = Number.parseInt(raw, base);
                if (Number.isNaN(index) || index < 0 || index >= words.length) return raw;
                return words[index] || raw;
            }),
        );
    }
}

function extractName(body: string, fileId: string): string {
    for (const pat of [
        /<h1 class="h5">\s*([^<]+?)\s*<\/h1>/i,
        /<meta[^>]+(?:property|name)=["']og:title["'][^>]*content=["']([^"']+)["']/i,
        /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:title["']/i,
        /<title>\s*([^<>]+?)\s*<\/title>/i,
    ]) {
        const m = pat.exec(body);
        if (m) {
            let name = unescapeHtml(m[1]).trim();
            name = name.replace(/\s*-\s*LuluStream(?:\.(?:mp4|m3u8))?\s*$/i, '');
            name = name.replace(/\.(?:mp4|m3u8)$/i, '');
            if (name && name.toLowerCase() !== 'lulustream') return name;
        }
    }
    return fileId;
}

function parseUrl(url: string): { host: string; fileId: string } {
    const m = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(url);
    if (!m) throw new Error(`Unsupported URL for LuluStream resolver: ${url}`);
    const host = m[1]
        .toLowerCase()
        .split(':')[0]
        .replace(/^www\./, '');
    const path = m[2] || '/';
    for (const pat of ID_PATTERNS) {
        const found = pat.exec(path);
        if (found) return { host, fileId: found[1] };
    }
    throw new Error(`No file id in ${url} (expected /d/<id>, /e/<id>, /embed-<id> or /<12 chars>)`);
}

function extractStreamUrl(body: string): { url: string | null; kind: 'mp4' | 'hls' | null } {
    const candidates: string[] = [];
    for (const pat of STREAM_PATTERNS) {
        for (const m of body.matchAll(pat)) {
            let cand = m[1];
            if (cand.startsWith('//')) cand = `https:${cand}`;
            if (cand.startsWith('http')) candidates.push(cand);
        }
    }
    const mp4 = candidates.find((u) => u.toLowerCase().includes('.mp4'));
    if (mp4) return { url: mp4, kind: 'mp4' };
    const hls = candidates.find((u) => u.toLowerCase().includes('.m3u8'));
    if (hls) return { url: hls, kind: 'hls' };
    return { url: null, kind: null };
}

async function fetchVideoPage(
    host: string,
    fileId: string,
    referer: string,
): Promise<{ status: number; body: string; finalUrl: string }> {
    try {
        return await fetchLulu(`https://${host}/d/${fileId}`, referer);
    } catch (err) {
        if (err instanceof HttpStatusError) {
            if (err.status === 404 || err.status === 403 || err.status === 429 || host === MAIN_DOMAIN) {
                throw err;
            }
        } else if (host === MAIN_DOMAIN) {
            throw err;
        }
    }
    return fetchLulu(`https://${MAIN_DOMAIN}/d/${fileId}`, referer);
}

export async function resolve(rawUrl: string): Promise<ResolverResult> {
    const url = rawUrl.trim();
    let host: string;
    let fileId: string;
    try {
        ({ host, fileId } = parseUrl(url));
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (!SUPPORTED_DOMAINS.has(host)) {
        return { success: false, error: `Host ${host} is not a known LuluStream domain` };
    }
    if (DEAD_DOMAINS.has(host)) host = MAIN_DOMAIN;

    let body: string;
    let pageUrl: string;
    try {
        const res = await fetchVideoPage(host, fileId, url);
        body = res.body;
        pageUrl = res.finalUrl;
    } catch (err) {
        if (err instanceof HttpStatusError) return httpErrorResult(err);
        return { success: false, error: `Failed to fetch ${url}: ${err instanceof Error ? err.message : String(err)}` };
    }

    if (OFFLINE_RE.test(body)) {
        return { success: false, error: 'Video not found (page is an offline stub)' };
    }

    let name = extractName(body, fileId);
    let { url: stream, kind } = extractStreamUrl(unpack(body).join('\n') || body);

    if (!stream) {
        try {
            const res2 = await fetchLulu(url, url);
            const second = extractStreamUrl(unpack(res2.body).join('\n') || res2.body);
            if (second.url) {
                stream = second.url;
                kind = second.kind;
                pageUrl = res2.finalUrl;
                if (name === fileId) name = extractName(res2.body, fileId);
            }
        } catch {
            // ignore
        }
    }

    if (!stream) {
        return { success: false, error: 'No stream found on the /d/ page (plugin defect or new layout)' };
    }

    if (kind === 'mp4' && !name.toLowerCase().endsWith('.mp4')) {
        name += '.mp4';
    }

    return {
        success: true,
        url: stream,
        name,
        kind,
        referer: pageUrl,
        host,
        id: fileId,
    };
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target), 30, 'LuluStream resolver');
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://lulustream.com/wx293snjzo8f';
    console.log(JSON.stringify(await cli(target)));
}
