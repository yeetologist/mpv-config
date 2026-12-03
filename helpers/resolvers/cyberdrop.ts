/**
 * Cyberdrop single-file resolver (/e/<id>, /f/<id>) -> signed CDN stream.
 *
 * Mirrors JDownloader's hoster/CyberdropMe.java: api/file/info/<id> gives name, size and an
 * auth_url; the auth_url returns {"url": signed CDN link}.
 */
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

const MAIN_DOMAIN = 'cyberdrop.cr'; // CyberdropMeAlbum.MAIN_CYBERDROP_DOMAIN; old domains redirect here
const FILE_RE = /^https?:\/\/(?:www\.)?cyberdrop\.(?:cr|me|to|cc|ch)\/(?:e|f)\/([A-Za-z0-9]+)/i;

interface CyberdropInfo {
    auth_url?: string;
    name?: string;
    size?: number;
}

interface CyberdropAuth {
    url?: string;
}

async function getJson<T>(url: string, referer: string): Promise<{ status: number; statusText: string; data?: T }> {
    const resp = await fetchWithTimeout(url, {
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Referer: referer },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { status: resp.status, statusText: resp.statusText };
    }
    const body = await resp.text();
    if (!body.trimStart().startsWith('{')) {
        throw new Error('API did not return JSON');
    }
    return { status: resp.status, statusText: resp.statusText, data: JSON.parse(body) as T };
}

export async function resolve(url: string): Promise<ResolverResult> {
    const m = FILE_RE.exec(url || '');
    if (!m) {
        return { success: false, error: 'Not a Cyberdrop file URL (/e/<id> or /f/<id>)' };
    }
    const fileId = m[1];
    const referer = `https://${MAIN_DOMAIN}/e/${fileId}`;
    const api = `https://api.${MAIN_DOMAIN}/api/file`;

    try {
        const infoRes = await getJson<CyberdropInfo>(`${api}/info/${fileId}`, referer);
        if (infoRes.status === 404) return { success: false, error: 'File not found (HTTP 404)' };
        if (infoRes.status === 403) {
            return { success: false, error: 'Cyberdrop API refused (HTTP 403, too many connections?)' };
        }
        if (!infoRes.data) return { success: false, error: `HTTP Error ${infoRes.status}: ${infoRes.statusText}` };

        const authUrl = infoRes.data.auth_url;
        if (!authUrl) return { success: false, error: 'No auth_url in file info' };

        const hostRe = new RegExp(`^https://api\\.${MAIN_DOMAIN.replace(/\./g, '\\.')}/`);
        if (!hostRe.test(authUrl)) {
            return { success: false, error: `Unexpected auth_url host: ${authUrl}` };
        }

        const authRes = await getJson<CyberdropAuth>(authUrl, referer);
        if (authRes.status === 404) return { success: false, error: 'File not found (HTTP 404)' };
        if (authRes.status === 403) {
            return { success: false, error: 'Cyberdrop API refused (HTTP 403, too many connections?)' };
        }
        if (!authRes.data) return { success: false, error: `HTTP Error ${authRes.status}: ${authRes.statusText}` };

        const direct = authRes.data.url;
        if (!direct || !String(direct).startsWith('https://')) {
            return { success: false, error: 'No direct URL in auth response' };
        }
        return {
            success: true,
            url: direct,
            name: infoRes.data.name || fileId,
            size: infoRes.data.size,
            referer,
        };
    } catch (err) {
        return { success: false, error: `Request failed: ${err instanceof Error ? err.message : String(err)}` };
    }
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target), 30, 'Cyberdrop resolver');
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://cyberdrop.cr/e/yTF7SuEwLJsTy';
    console.log(JSON.stringify(await cli(target)));
}
