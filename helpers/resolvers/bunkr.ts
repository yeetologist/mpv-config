/**
 * Bunkr single-file resolver.
 * Mirrors JDownloader's hoster/Bunkr.java & decrypter/BunkrAlbum.java.
 */
import { extname } from 'node:path';
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

// >>> JD-SYNC: bunkr (generated from decrypter/BunkrAlbum.java; run helpers/jd_sync.ts --apply)
export const MAIN_BUNKR_DOMAIN = 'bunkr.si';
export const BUNKR_ALBUM_DOMAINS = new Set([
    'bunkr.ac',
    'bunkr.ax',
    'bunkr.black',
    'bunkr.cat',
    'bunkr.ci',
    'bunkr.cr',
    'bunkr.cx',
    'bunkr.es',
    'bunkr.fi',
    'bunkr.is',
    'bunkr.la',
    'bunkr.media',
    'bunkr.ph',
    'bunkr.pk',
    'bunkr.ps',
    'bunkr.red',
    'bunkr.ru',
    'bunkr.se',
    'bunkr.si',
    'bunkr.site',
    'bunkr.sk',
    'bunkr.su',
    'bunkr.ws',
    'bunkrr.ru',
    'bunkrr.su',
    'bunkrrr.org',
]);
export const DEAD_BUNKR_DOMAINS = new Set([
    'bunkr.black',
    'bunkr.is',
    'bunkr.la',
    'bunkr.ru',
    'bunkr.se',
    'bunkr.su',
    'bunkrr.su',
]);
// <<< JD-SYNC: bunkr

const MAINTENANCE_PATTERNS = [
    '/maintenance-vid.mp4',
    '/v/maintenance-kek-bunkr.webm',
    '/maintenance.mp4',
    '/maint.mp4',
];

const ARCHIVE_EXTS = new Set([
    '.zip',
    '.rar',
    '.7z',
    '.tar',
    '.gz',
    '.bz2',
    '.xz',
    '.zst',
    '.lz',
    '.lzma',
    '.tgz',
    '.tbz',
    '.tbz2',
    '.txz',
    '.tzst',
    '.cab',
    '.iso',
    '.ace',
    '.arj',
    '.lzh',
    '.lha',
    '.rev',
    '.par',
    '.par2',
]);
const SPLIT_ARCHIVE_RE = /\.(?:r\d{2,3}|z\d{2,3}|(?:7z|zip|rar)\.\d{3}|part\d+\.rar|\d{3})$/i;

function isArchiveName(value: string | null | undefined): boolean {
    const text = String(value ?? '').trim();
    if (!text) return false;
    let lower = text.split('?')[0].split('#')[0];
    try {
        lower = decodeURIComponent(lower);
    } catch {
        // ignore malformed percent encoding
    }
    lower = lower.toLowerCase();
    return ARCHIVE_EXTS.has(extname(lower)) || SPLIT_ARCHIVE_RE.test(lower);
}

function isMaintenanceUrl(url: string | null | undefined): boolean {
    if (!url) return false;
    const lower = url.toLowerCase();
    return MAINTENANCE_PATTERNS.some((p) => lower.endsWith(p) || lower.includes(`${p}?`));
}

function rewriteDeadBunkrDomain(url: string): string {
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        const bareHost = host.replace(/^www\./, '');
        if (DEAD_BUNKR_DOMAINS.has(bareHost) && !host.startsWith('get.') && !host.startsWith('dl.')) {
            parsed.hostname = MAIN_BUNKR_DOMAIN;
            return parsed.toString();
        }
    } catch {
        // ignore
    }
    return url;
}

function encodePathFilename(path: string): string {
    const lastSlash = path.lastIndexOf('/');
    if (lastSlash === -1) return encodeURIComponent(path);
    return path.slice(0, lastSlash + 1) + encodeURIComponent(path.slice(lastSlash + 1));
}

async function fetchPage(url: string): Promise<{ html: string; finalUrl: string }> {
    const resp = await fetchWithTimeout(url, {
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 12000,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    return { html: await resp.text(), finalUrl: resp.url || url };
}

export async function resolve(rawUrl: string): Promise<ResolverResult> {
    const url = rewriteDeadBunkrDomain(rawUrl);

    let html: string;
    let finalUrl: string;
    try {
        ({ html, finalUrl } = await fetchPage(url));
    } catch (firstErr) {
        try {
            const u = new URL(url);
            u.hostname = MAIN_BUNKR_DOMAIN;
            ({ html, finalUrl } = await fetchPage(u.toString()));
        } catch (retryErr) {
            return {
                success: false,
                error: `Failed to fetch Bunkr page: ${firstErr instanceof Error ? firstErr.message : String(firstErr)} (main-domain retry via ${MAIN_BUNKR_DOMAIN} failed: ${retryErr instanceof Error ? retryErr.message : String(retryErr)})`,
            };
        }
    }

    // Extract clean filename (Bunkr.java lines 195-210)
    let name: string | null = null;
    for (const pat of [
        /<!--\s*Debug:\s*Original=([^,\r\n]+)/,
        /<h1[^>]*class=["'][^"']*text-subs[^"']*["'][^>]*>([\s\S]*?)<\/h1>/,
        /<h1[^>]*>([^<]+)<\/h1>/,
        /<title>([^<]+)<\/title>/,
    ]) {
        const m = pat.exec(html);
        if (m) {
            const candidate = unescapeHtml(m[1])
                .replace(/\s*\|\s*Bunkr.*$/i, '')
                .trim();
            if (candidate && candidate.toLowerCase() !== 'bunkr' && candidate.toLowerCase() !== 'file') {
                name = candidate;
                break;
            }
        }
    }

    if (isArchiveName(name)) {
        return { success: false, error: `Skipping compressed archive: ${name}` };
    }

    // Path 1: jsCDN & signUrl (Bunkr.java lines 726-760)
    const cdnM = /(?:var|const|let)\s+jsCDN\s*=\s*["']([^"']+)["']/.exec(html);
    const signM = /(?:var|const|let)\s+signUrl\s*=\s*["']([^"']+)["']/.exec(html);
    if (cdnM && signM) {
        const cdn = cdnM[1].replace(/\\\//g, '/');
        const sign = signM[1].replace(/\\\//g, '/');
        if (isMaintenanceUrl(cdn)) {
            return { success: false, error: 'Bunkr CDN node is currently under maintenance' };
        }
        try {
            const parsedCdn = new URL(cdn);
            const sResp = await fetchWithTimeout(`${sign}?path=${encodeURIComponent(parsedCdn.pathname)}`, {
                headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: finalUrl },
                timeoutMs: 10000,
            });
            const tokenData = (await sResp.json()) as { token?: string; ex?: string };
            if (tokenData.token && tokenData.ex) {
                let signedUrl = `${cdn}?token=${tokenData.token}&ex=${tokenData.ex}`;
                if (name) signedUrl += `&n=${encodeURIComponent(name)}`;
                if (isArchiveName(name) || isArchiveName(parsedCdn.pathname)) {
                    return { success: false, error: `Skipping compressed archive: ${name || signedUrl}` };
                }
                return { success: true, url: signedUrl, name };
            }
        } catch {
            // Fall through to Path 2
        }
    }

    // Path 2: Two-hop nextStepURL -> /api/_001_v2 (Bunkr.java lines 622-725)
    let stepHtml = html;
    let stepUrl = finalUrl;
    if (!/\/file\/(\d+)/.test(finalUrl) && !/data-id=["'](\d+)["']/.test(stepHtml)) {
        const nextStepM = /(https?:\/\/(?:get|dl)\.[^/"'<>]+\/file\/\d+)/.exec(stepHtml);
        if (nextStepM) {
            try {
                const nsResp = await fetchWithTimeout(nextStepM[1], {
                    headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: finalUrl },
                    timeoutMs: 12000,
                });
                if (nsResp.ok) {
                    stepHtml = await nsResp.text();
                    stepUrl = nsResp.url || nextStepM[1];
                }
            } catch {
                // ignore
            }
        }
    }

    const internalIdM = /data-id=["'](\d+)["']/.exec(stepHtml) || /\/file\/(\d+)/.exec(stepUrl);
    const signServiceM = /(?:var|const|let)\s+SIGN_SERVICE_URL\s*=\s*['"](https?:[^'"]+)/.exec(stepHtml);
    if (internalIdM && signServiceM) {
        const fileId = internalIdM[1];
        const signService = signServiceM[1].replace(/\\\//g, '/');
        const parsedStep = new URL(stepUrl);
        const apiUrl = `${parsedStep.origin}/api/_001_v2`;
        try {
            const aResp = await fetchWithTimeout(apiUrl, {
                method: 'POST',
                body: JSON.stringify({ id: fileId }),
                headers: {
                    'User-Agent': DEFAULT_USER_AGENT,
                    'Content-Type': 'application/json',
                    Referer: stepUrl,
                    Origin: parsedStep.origin,
                },
                timeoutMs: 10000,
            });
            const apiData = (await aResp.json()) as { mediafiles?: string; path?: string };
            if (apiData.mediafiles && apiData.path) {
                const urlEncodedPath = encodePathFilename(apiData.path);
                if (!name) name = apiData.path.split('/').pop() || null;
                const sResp = await fetchWithTimeout(`${signService}?path=${encodeURIComponent(apiData.path)}`, {
                    headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: stepUrl },
                    timeoutMs: 10000,
                });
                const tData = (await sResp.json()) as { token: string; ex: string };
                let signedUrl = `${apiData.mediafiles}${urlEncodedPath}?token=${tData.token}&ex=${tData.ex}`;
                if (name) signedUrl += `&n=${encodeURIComponent(name)}`;
                if (isMaintenanceUrl(signedUrl)) {
                    return { success: false, error: 'Bunkr CDN node is currently under maintenance' };
                }
                if (isArchiveName(name) || isArchiveName(new URL(signedUrl).pathname)) {
                    return { success: false, error: `Skipping compressed archive: ${name || signedUrl}` };
                }
                return { success: true, url: signedUrl, name };
            }
        } catch {
            // Fall through to Path 3
        }
    }

    // Path 3: Direct <source src="..."> fallback
    const srcM = /<source[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html);
    if (srcM) {
        const directUrl = unescapeHtml(srcM[1]);
        if (isMaintenanceUrl(directUrl)) {
            return { success: false, error: 'Bunkr CDN node is currently under maintenance' };
        }
        if (isArchiveName(name) || isArchiveName(new URL(directUrl).pathname)) {
            return { success: false, error: `Skipping compressed archive: ${name || directUrl}` };
        }
        return { success: true, url: directUrl, name };
    }

    return { success: false, error: 'Could not extract Bunkr media stream' };
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target), 30, 'Bunkr resolver');
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://bunkr.si/f/5hSMi7GLvkgPh';
    console.log(JSON.stringify(await cli(target)));
}
