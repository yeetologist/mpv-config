/**
 * DoodStream resolver for mpv - port of JDownloader hoster/DoodstreamCom.java.
 *
 * 1. /d/<id> -> <iframe src="/e/<id>"> (or #poopiframe -> /playr.php?id=<id>)
 * 2. Embed page -> '/pass_md5/<hash>/<token>' and '&token=<token>'
 * 3. GET pass_md5 with X-Requested-With: XMLHttpRequest + Referer -> CDN base URL
 * 4. dllink = base + '?token=' + token + '&expiry=' + Date.now()
 */
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

// >>> JD-SYNC: dood (generated from hoster/DoodstreamCom.java; run helpers/jd_sync.ts --apply)
export const SUPPORTED_DOMAINS = new Set([
    'all3do.com',
    'd-s.io',
    'd0000d.com',
    'd000d.com',
    'd0o0d.com',
    'do0od.com',
    'do7go.com',
    'dood.cx',
    'dood.la',
    'dood.li',
    'dood.one',
    'dood.pm',
    'dood.re',
    'dood.sh',
    'dood.so',
    'dood.tech',
    'dood.to',
    'dood.watch',
    'dood.wf',
    'dood.work',
    'dood.ws',
    'dood.yt',
    'doodapi.com',
    'doods.pro',
    'doodstream.co',
    'doodstream.com',
    'dooodster.com',
    'dooood.com',
    'doply.net',
    'ds2play.com',
    'ds2video.com',
    'dsvplay.com',
    'myvidplay.com',
    'playmogo.com',
    'vide0.net',
    'vidply.com',
    'vvide0.com',
]);
// <<< JD-SYNC: dood

class HttpStatusError extends Error {
    constructor(
        public readonly status: number,
        public readonly statusText: string,
    ) {
        super(`HTTP ${status}: ${statusText}`);
    }
}

async function fetchDood(
    jar: CookieJar,
    url: string,
    referer?: string,
    extraHeaders?: Record<string, string>,
    timeoutMs = 20000,
): Promise<{ status: number; body: string; finalUrl: string }> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(referer ? { Referer: referer } : {}),
        ...(extraHeaders ?? {}),
    };
    const resp = await fetchWithTimeout(url, { jar, headers, timeoutMs });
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

export function doodExe(crp?: string | null, crs?: string | null): string | null {
    if (!crp || !crs) return null;
    if (crp === 'N_crp') return crs;
    const base = Array.from(crp).sort().join('');
    let text = '';
    for (const ch of crs) {
        const idx = crp.indexOf(ch);
        if (idx >= 0) text += base[idx];
    }
    return text
        .replaceAll('+.+', '(')
        .replaceAll('+..+', ')')
        .replaceAll('+-+', '[')
        .replaceAll('+--+', ']')
        .replaceAll('+', ' ');
}

function extractName(body: string): string | null {
    for (const pat of [
        /<meta[^>]+name=["']og:title["'][^>]*content=["']([^"']*)["']/i,
        /<meta[^>]+content=["']([^"']*)["'][^>]*name=["']og:title["']/i,
        /videoInfo\s*:\s*\{\s*title\s*:\s*"([^"]*)"/i,
        /<title>\s*([^<>"]*?)\s*<\/title>/i,
    ]) {
        const m = pat.exec(body);
        if (m) {
            const name = unescapeHtml(m[1])
                .trim()
                .replace(/\s*-\s*DoodStream(?:\.com)?\s*$/i, '')
                .replace(/\s*-\s*PoopHD$/i, '');
            if (name) return name;
        }
    }
    return null;
}

async function cptrNameAndSize(jar: CookieJar, body: string, pageUrl: string): Promise<[string | null, string | null]> {
    const m = /'(\/cptr\/[^<>"']+)'/.exec(body);
    if (!m) return [null, null];
    try {
        const { body: payload } = await fetchDood(jar, new URL(m[1], pageUrl).toString(), pageUrl);
        const data = JSON.parse(payload) as {
            ttl?: { crp?: string; crs?: string };
            siz?: { crp?: string; crs?: string };
        };
        const name = doodExe(data.ttl?.crp, data.ttl?.crs);
        const size = doodExe(data.siz?.crp, data.siz?.crs);
        return [name ? name.trim() : null, size ? size.trim() : null];
    } catch {
        return [null, null];
    }
}

function isOfflineEmbed(body: string): boolean {
    return (
        /<h1>\s*Not Found\s*<\/h1>\s*<p>\s*video you are looking for is not found/i.test(body) &&
        !body.includes('</video>')
    );
}

export async function resolve(rawUrl: string): Promise<ResolverResult> {
    const url = rawUrl.trim();
    const match = /^https?:\/\/([^/]+)\/([dDeE])\/([A-Za-z0-9]+)/.exec(url);
    if (!match) {
        return { success: false, error: `Unsupported URL for DoodStream resolver: ${url}` };
    }

    const host = match[1].toLowerCase().replace(/^www\./, '');
    if (!SUPPORTED_DOMAINS.has(host)) {
        return { success: false, error: `Host ${host} is not a known DoodStream domain` };
    }

    const kind = match[2].toLowerCase();
    const fileId = match[3];
    const jar = new CookieJar();

    let body: string;
    let pageUrl: string;
    try {
        const res = await fetchDood(jar, url);
        body = res.body;
        pageUrl = res.finalUrl;
    } catch (err) {
        if (err instanceof HttpStatusError) return httpErrorResult(err);
        return { success: false, error: `Failed to fetch ${url}: ${err instanceof Error ? err.message : String(err)}` };
    }

    if (/<title>\s*Video not found\s*\|\s*DoodStream\s*<\/title>/i.test(body)) {
        return { success: false, error: 'Video not found' };
    }

    let name = extractName(body);
    let embedUrl = pageUrl;

    if (kind === 'd') {
        const iframe = /<iframe[^>]*src=["']((?:https?:)?\/\/[^"']*?\/e\/[A-Za-z0-9]+|\/e\/[A-Za-z0-9]+)["']/i.exec(
            body,
        );
        if (iframe) {
            embedUrl = new URL(iframe[1], pageUrl).toString();
        } else if (/id=["']poopiframe["']/.test(body)) {
            embedUrl = new URL(`/playr.php?id=${fileId}`, pageUrl).toString();
        } else {
            return {
                success: false,
                error: 'No /e/ player iframe on the download page (offline link or unsupported clone)',
            };
        }

        if (embedUrl !== pageUrl) {
            try {
                const res = await fetchDood(jar, embedUrl, url);
                body = res.body;
                pageUrl = res.finalUrl;
            } catch (err) {
                if (err instanceof HttpStatusError) return httpErrorResult(err);
                return {
                    success: false,
                    error: `Failed to fetch embed page: ${err instanceof Error ? err.message : String(err)}`,
                };
            }
            name = name || extractName(body);
        }
    }

    if (!name) {
        const [cptrName] = await cptrNameAndSize(jar, body, pageUrl);
        name = cptrName;
    }
    if (!name) name = extractName(body);
    if (!name) name = fileId;

    if (/op=validate&gc_response=/.test(body)) {
        return { success: false, error: 'Host demands a captcha; open the link in a browser once' };
    }
    if (isOfflineEmbed(body)) {
        return { success: false, error: 'Video not found (embed page is a Not Found stub)' };
    }

    const passMd5 = /'(\/pass_md5\/[^<>"']+)'/.exec(body);
    const token = /&token=([a-z0-9]+)/.exec(body);
    if (!passMd5 || !token) {
        return {
            success: false,
            error: 'pass_md5/token not found on the embed page (plugin defect or new clone layout)',
        };
    }

    let base: string;
    try {
        const res = await fetchDood(jar, new URL(passMd5[1], pageUrl).toString(), embedUrl, {
            'X-Requested-With': 'XMLHttpRequest',
        });
        base = res.body.trim();
    } catch (err) {
        if (err instanceof HttpStatusError) return httpErrorResult(err);
        return {
            success: false,
            error: `pass_md5 request failed: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    if (!base.startsWith('http')) {
        return {
            success: false,
            error: `pass_md5 returned an unusable base URL: ${JSON.stringify(base.slice(0, 80))}`,
        };
    }

    const sep = base.includes('?') ? '&' : '?';
    const dllink = `${base}${sep}token=${token[1]}&expiry=${Date.now()}`;
    if (!name.toLowerCase().endsWith('.mp4')) name += '.mp4';

    return {
        success: true,
        url: dllink,
        name,
        referer: embedUrl,
        host,
        id: fileId,
    };
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target), 30, 'DoodStream resolver');
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://playmogo.com/d/d7sswey2tb6x';
    console.log(JSON.stringify(await cli(target)));
}
