/**
 * Turbo.cr / SaintTo single-file resolver.
 * Mirrors JDownloader's hoster/SaintTo.java.
 */
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

// >>> JD-SYNC: saint (generated from hoster/SaintTo.java; run helpers/jd_sync.ts --apply)
export const SUPPORTED_DOMAINS = new Set(['saint.to', 'saint2.cr', 'saint2.su', 'turbo.cr', 'turbovid.cr']);
// <<< JD-SYNC: saint

interface SignResponse {
    success?: boolean;
    url?: string;
    filename?: string;
    original_filename?: string;
}

function extractDomainAndId(url: string): { domain: string; fileId: string | null } {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { domain: '', fileId: null };
    }
    const domain = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathWithQuery = parsed.pathname + (parsed.search || '');

    // Match /v/<id>, /d/<id>, /e/<id>, /embed/<id>, /api/download.php?file=<id> (SaintTo.java lines 71-75)
    for (const pat of [/\/(?:v|d|e|embed)\/([A-Za-z0-9\-_]+)/i, /\/api\/download\.php\?file=([a-zA-Z0-9_/+=\-%]+)/i]) {
        const m = pat.exec(pathWithQuery);
        if (m) return { domain, fileId: m[1] };
    }
    return { domain, fileId: null };
}

export async function resolve(url: string): Promise<ResolverResult> {
    const extracted = extractDomainAndId(url);
    const fileId = extracted.fileId;
    if (!fileId) {
        return { success: false, error: `Could not extract file ID from URL: ${url}` };
    }

    let domain = extracted.domain;
    let substitutedFrom: string | null = null;
    if (!SUPPORTED_DOMAINS.has(domain)) {
        substitutedFrom = domain;
        domain = 'turbo.cr';
    }

    // 1. Primary method: /api/sign?v=<id> (SaintTo.java lines 253-267)
    try {
        const apiUrl = `https://${domain}/api/sign?v=${encodeURIComponent(fileId)}`;
        const resp = await fetchWithTimeout(apiUrl, {
            headers: {
                'User-Agent': DEFAULT_USER_AGENT,
                Referer: `https://${domain}/embed/${fileId}`,
                Accept: 'application/json, text/plain, */*',
            },
            timeoutMs: 7000,
        });
        if (resp.ok) {
            const data = (await resp.json()) as SignResponse;
            if (data.success && data.url) {
                return {
                    success: true,
                    url: data.url,
                    name: data.filename || data.original_filename || `${fileId}.mp4`,
                    file_id: fileId,
                    domain,
                };
            }
        }
    } catch {
        // Fall through to HTML scrape
    }

    // 2. Fallback: Scrape HTML for <source src="...">, <video src="...">, or Download link (SaintTo.java lines 246-250)
    let pageUrls = [
        `https://${domain}/v/${fileId}`,
        `https://${domain}/d/${fileId}`,
        `https://${domain}/embed/${fileId}`,
    ];
    if (url.includes('/d/')) {
        pageUrls = [
            `https://${domain}/d/${fileId}`,
            `https://${domain}/v/${fileId}`,
            `https://${domain}/embed/${fileId}`,
        ];
    } else if (url.includes('/embed/') || url.includes('/e/')) {
        pageUrls = [
            `https://${domain}/embed/${fileId}`,
            `https://${domain}/v/${fileId}`,
            `https://${domain}/d/${fileId}`,
        ];
    }

    for (const pUrl of pageUrls) {
        try {
            const resp = await fetchWithTimeout(pUrl, {
                headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: `https://${domain}/` },
                timeoutMs: 5000,
            });
            if (!resp.ok) continue;
            const html = await resp.text();

            const nameM =
                /id=["'](?:videoTitle|fileName)["'][^>]*>([^<]+)</.exec(html) || /<title>([^<]+)<\/title>/.exec(html);
            const filename = nameM ? unescapeHtml(nameM[1]).split('—')[0].split('|')[0].trim() : `${fileId}.mp4`;

            const srcM =
                /<(?:source|video)[^>]*\s+src=["'](https?:\/\/[^"']+)["']/i.exec(html) ||
                /<a[^>]*\s+href=["'](https?:\/\/[^"']+)["'][^>]*>\s*Download/i.exec(html);
            if (srcM) {
                return {
                    success: true,
                    url: unescapeHtml(srcM[1]),
                    name: filename,
                    file_id: fileId,
                    domain,
                };
            }
        } catch {
            // Try next URL
        }
    }

    const note = substitutedFrom ? ` (${substitutedFrom} is not a JDownloader-supported host, tried ${domain})` : '';
    return { success: false, error: `Failed to resolve media stream for turbo.cr ID ${fileId}${note}` };
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target.trim()), 30, 'Turbo.cr resolver');
}

if (import.meta.main) {
    if (process.argv.length < 3) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
        process.exit(1);
    }
    console.log(JSON.stringify(await cli(process.argv[2])));
}
