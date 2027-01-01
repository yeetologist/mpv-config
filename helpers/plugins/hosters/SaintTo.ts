import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import { signResponse } from '../../lib/resolver_schemas.ts';
import * as schema from '../../lib/schema.ts';

export const SUPPORTED_DOMAINS = new Set(['saint.to', 'saint2.cr', 'saint2.su', 'turbo.cr', 'turbovid.cr']);

function extractDomainAndId(url: string): { domain: string; fileId: string | null } {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { domain: '', fileId: null };
    }
    const domain = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathWithQuery = parsed.pathname + (parsed.search || '');

    for (const pat of [/\/(?:v|d|e|embed)\/([A-Za-z0-9\-_]+)/i, /\/api\/download\.php\?file=([a-zA-Z0-9_/+=\-%]+)/i]) {
        const m = pat.exec(pathWithQuery);
        if (m) return { domain, fileId: required(m[1]) };
    }
    return { domain, fileId: null };
}

export async function resolveUrl(url: string): Promise<ResolverResult> {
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
            const data = schema.read(await schema.response(resp), signResponse);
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
    } catch {}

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
            const filename = nameM
                ? unescapeHtml(required(nameM[1]))
                      .replace(/[—|][\s\S]*$/, '')
                      .trim()
                : `${fileId}.mp4`;

            const srcM =
                /<(?:source|video)[^>]*\s+src=["'](https?:\/\/[^"']+)["']/i.exec(html) ||
                /<a[^>]*\s+href=["'](https?:\/\/[^"']+)["'][^>]*>\s*Download/i.exec(html);
            if (srcM) {
                return {
                    success: true,
                    url: unescapeHtml(required(srcM[1])),
                    name: filename,
                    file_id: fileId,
                    domain,
                };
            }
        } catch {}
    }

    const note = substitutedFrom ? ` (${substitutedFrom} is not a JDownloader-supported host, tried ${domain})` : '';
    return { success: false, error: `Failed to resolve media stream for turbo.cr ID ${fileId}${note}` };
}

export const deadlineSec = 30;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    if (process.argv[2] === undefined) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
        process.exit(1);
    }
    const targetUrl = process.argv[2];
    console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(targetUrl), deadlineSec, 'SaintTo')));
}
