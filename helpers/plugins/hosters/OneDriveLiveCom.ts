import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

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
        const json = schema.read(
            await schema.response(resp),
            schema.object({
                name: schema.optional(schema.text),
                '@content.downloadUrl': schema.optional(schema.text),
                children: schema.optional(
                    schema.array(
                        schema.object({
                            name: schema.optional(schema.text),
                            '@content.downloadUrl': schema.optional(schema.text),
                        }),
                    ),
                ),
            }),
        );
        const dl = json['@content.downloadUrl'] || json.children?.[0]?.['@content.downloadUrl'];
        if (dl) {
            return compact({
                success: true,
                url: dl,
                name: json.name || json.children?.[0]?.name,
            });
        }
    }

    if (ctx.url.includes('onedrive.live.com/redir?')) {
        return compact({
            success: true,
            url: ctx.url.replace('/redir?', '/download?'),
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
        });
    }

    return { success: false, error: `OneDriveLiveCom: unable to resolve shared link (HTTP ${resp.status})` };
}
