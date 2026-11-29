/**
 * FexNet resolver (fex.net).
 * Port of JDownloader's hoster/FexNet.java:
 * Obtains anonymous JWT from `https://api.fex.net/api/v1/anonymous/upload-token`
 * and queries `/api/v2/file/share/tree/<shareKey>` -> `download_url`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const shareM = /\/s\/([a-z0-9]+)/i.exec(ctx.url);
    if (!shareM) {
        return { success: false, error: 'FexNet: unsupported URL (expected /s/<shareKey>)' };
    }

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'application/json' };
    const tokResp = await fetchWithTimeout('https://api.fex.net/api/v1/anonymous/upload-token', {
        jar: ctx.jar,
        headers,
        timeoutMs: 12000,
    });
    if (!tokResp.ok) {
        return { success: false, error: `FexNet: token API HTTP ${tokResp.status}` };
    }
    const tokJson = (await tokResp.json()) as { token?: string };
    const authHeaders = tokJson.token ? { ...headers, Authorization: `Bearer ${tokJson.token}` } : headers;

    const treeResp = await fetchWithTimeout(`https://api.fex.net/api/v2/file/share/tree/${shareM[1]}`, {
        jar: ctx.jar,
        headers: authHeaders,
        timeoutMs: 15000,
    });
    if (treeResp.status === 404) {
        return { success: false, error: 'FexNet: share not found (HTTP 404)' };
    }
    if (!treeResp.ok) {
        return { success: false, error: `FexNet: tree API HTTP ${treeResp.status}` };
    }

    const tree = (await treeResp.json()) as {
        tree?: { children?: Array<{ name?: string; download_url?: string; is_dir?: boolean }> };
    };
    const file = (tree.tree?.children ?? []).find((c) => !c.is_dir && c.download_url);
    if (file?.download_url) {
        return {
            success: true,
            url: file.download_url,
            name: file.name,
            headers: tokJson.token ? { Authorization: `Bearer ${tokJson.token}` } : undefined,
        };
    }

    return { success: false, error: 'FexNet: no downloadable file found in share' };
}
