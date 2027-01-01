import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { cyberdropAuth, cyberdropInfo } from '../../lib/resolver_schemas.ts';
import * as schema from '../../lib/schema.ts';

const MAIN_DOMAIN = 'cyberdrop.cr';
const FILE_RE = /^https?:\/\/(?:www\.)?cyberdrop\.(?:cr|me|to|cc|ch)\/(?:e|f)\/([A-Za-z0-9]+)/i;

async function getJson<S extends schema.Schema>(
    expected: S,
    url: string,
    referer: string,
): Promise<{ status: number; statusText: string; data?: schema.Input<S> }> {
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
    return { status: resp.status, statusText: resp.statusText, data: schema.read(schema.parse(body), expected) };
}

export async function resolveUrl(url: string): Promise<ResolverResult> {
    const m = FILE_RE.exec(url || '');
    if (!m) {
        return { success: false, error: 'Not a Cyberdrop file URL (/e/<id> or /f/<id>)' };
    }
    const fileId = m[1];
    const referer = `https://${MAIN_DOMAIN}/e/${fileId}`;
    const api = `https://api.${MAIN_DOMAIN}/api/file`;

    try {
        const infoRes = await getJson(cyberdropInfo, `${api}/info/${fileId}`, referer);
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

        const authRes = await getJson(cyberdropAuth, authUrl, referer);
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

export const deadlineSec = 30;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://cyberdrop.cr/e/yTF7SuEwLJsTy';
    console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(target), deadlineSec, 'CyberdropMe')));
}
