/**
 * OneDriveLiveCom resolver (onedrive.live.com, 1drv.ms).
 * Port of JDownloader's hoster/OneDriveLiveCom.java:
 * Uses OneDrive Shares API (`api.onedrive.com/v1.0/shares/u!<base64url>/root`) to fetch `@content.downloadUrl`.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function encodeOneDriveShareToken(rawUrl: string): string {
    const b64 = Buffer.from(rawUrl, 'utf8')
        .toString('base64')
        .replace(/=+$/, '')
        .replace(/\//g, '_')
        .replace(/\+/g, '-');
    return `u!${b64}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const shareToken = encodeOneDriveShareToken(ctx.url);
    const apiUrl = `https://api.onedrive.com/v1.0/shares/${shareToken}/root?expand=children`;
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Prefer: 'redeemSharingLinkIfNecessary',
    };

    const resp = await fetchWithTimeout(apiUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.ok) {
        const json = (await resp.json()) as {
            name?: string;
            '@content.downloadUrl'?: string;
            children?: Array<{ name?: string; '@content.downloadUrl'?: string }>;
        };
        const dl = json['@content.downloadUrl'] || json.children?.[0]?.['@content.downloadUrl'];
        if (dl) {
            return {
                success: true,
                url: dl,
                name: json.name || json.children?.[0]?.name,
            };
        }
    }

    // Fallback: transform /redir? to /download?
    if (ctx.url.includes('onedrive.live.com/redir?')) {
        return {
            success: true,
            url: ctx.url.replace('/redir?', '/download?'),
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
        };
    }

    return { success: false, error: `OneDriveLiveCom: unable to resolve shared link (HTTP ${resp.status})` };
}
