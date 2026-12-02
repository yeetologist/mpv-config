/**
 * BoxCom resolver (box.com, app.box.com).
 * Port of JDownloader's hoster/BoxCom.java:139-299 (shared-file token flow):
 * 1. GET share page -> `requestToken`
 * 2. POST /app-api/enduserapp/elements/tokens {"fileIDs":["file_<id>"]} -> `read` token
 * 3. GET api.box.com/2.0/files/<id> -> `download_url` when downloadable, else
 *    build the `representations/mp4` URL (dash template with `/dash/` replaced by `/mp4/`)
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function parseBoxRequestToken(html: string): string | null {
    const m = /Box\.config\.requestToken\s*=\s*'([^']+)'/.exec(html) ?? /requestToken"\s*:\s*"([^"]+)"/.exec(html);
    return m ? m[1] : null;
}

interface BoxRepresentationEntry {
    representation?: string;
    content?: { url_template?: string };
}

/** JD-SYNC: hoster/BoxCom.java:238-279 - prefer mp4 representation of a stream-only file. */
export function buildBoxRepresentationUrl(
    fileId: string,
    fileVersionId: string,
    entries: BoxRepresentationEntry[] | undefined,
    accessToken: string,
    sharedName: string,
): string | null {
    const query = `access_token=${encodeURIComponent(accessToken)}&shared_link=${encodeURIComponent(
        `https://app.box.com/s/${sharedName}`,
    )}`;
    for (const entry of entries ?? []) {
        if (entry.representation?.toLowerCase() !== 'dash') continue;
        const template = entry.content?.url_template;
        if (template?.includes('/dash/')) return `${template.replace('/dash/', '/mp4/')}?${query}`;
        return (
            'https://public.boxcloud.com/api/2.0/internal_files/' +
            `${fileId}/versions/${fileVersionId}/representations/mp4/content/?${query}`
        );
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const shareM = /\/s(?:hared)?\/([a-z0-9]{20,32})\/file\/(\d+)/i.exec(ctx.url);
    if (!shareM) {
        return { success: false, error: 'BoxCom: unsupported URL (expected /s/<shareKey>/file/<id>)' };
    }
    const sharedName = shareM[1];
    const fileId = shareM[2];
    const shareUrl = ctx.url.replace(/^http:/i, 'https:').replace('box.net/', 'box.com/');
    const rootUrl = shareUrl.replace(/\/file\/\d+.*$/, '');
    const origin = new URL(shareUrl).origin;

    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        'Accept-Language': 'en-gb, en;q=0.8',
    };

    const pageResp = await fetchWithTimeout(rootUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (pageResp.status === 404) {
        return { success: false, error: 'BoxCom: shared file not found (HTTP 404)' };
    }
    if (!pageResp.ok) {
        return { success: false, error: `BoxCom: HTTP ${pageResp.status}` };
    }
    const html = await pageResp.text();
    if (/passwordRequired|incorrectPassword/.test(html)) {
        return { success: false, error: 'BoxCom: link is password protected', password_required: true };
    }

    const requestToken = parseBoxRequestToken(html);
    if (!requestToken) {
        return { success: false, error: 'BoxCom: requestToken not found on shared page' };
    }

    const tokenResp = await fetchWithTimeout(`${origin}/app-api/enduserapp/elements/tokens`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            'Content-Type': 'application/json',
            'Request-Token': requestToken,
            'X-Request-Token': requestToken,
            'X-Box-EndUser-API': `sharedName=${sharedName}`,
            'X-Box-Client-Name': 'box_preview_client',
            'X-Box-Client-Version': 'development',
            Origin: origin,
        },
        body: JSON.stringify({ fileIDs: [`file_${fileId}`] }),
        timeoutMs: 15000,
    });
    if (!tokenResp.ok) {
        return { success: false, error: `BoxCom: token API HTTP ${tokenResp.status}` };
    }
    const tokenJson = (await tokenResp.json()) as Record<string, { read?: string }>;
    const readToken = tokenJson[`file_${fileId}`]?.read;
    if (!readToken) {
        return { success: false, error: 'BoxCom: read token missing in token API response' };
    }

    const apiHeaders: Record<string, string> = {
        ...headers,
        Authorization: `Bearer ${readToken}`,
        BoxApi: `shared_link=https://app.box.com/s/${sharedName}`,
        Origin: 'https://app.box.com',
    };
    const fields =
        'permissions,shared_link,sha1,file_version,name,size,extension,representations,watermark_info,' +
        'authenticated_download_url,is_download_available';
    const infoResp = await fetchWithTimeout(`https://api.box.com/2.0/files/${fileId}?fields=${fields}`, {
        jar: ctx.jar,
        headers: { ...apiHeaders, 'X-Box-Client-Name': 'ContentPreview' },
        timeoutMs: 15000,
    });
    if (!infoResp.ok) {
        return { success: false, error: `BoxCom: file info API HTTP ${infoResp.status}` };
    }
    const info = (await infoResp.json()) as {
        name?: string;
        permissions?: { can_download?: boolean };
        file_version?: { id?: string };
        representations?: { entries?: BoxRepresentationEntry[] };
    };

    if (info.permissions?.can_download) {
        const dlResp = await fetchWithTimeout(`https://api.box.com/2.0/files/${fileId}?fields=download_url`, {
            jar: ctx.jar,
            headers: {
                ...apiHeaders,
                'X-Box-Client-Name': 'box-content-preview',
                'X-Box-Client-Version': '1.54.0',
            },
            timeoutMs: 15000,
        });
        if (dlResp.ok) {
            const dlJson = (await dlResp.json()) as { download_url?: string };
            if (dlJson.download_url) {
                return {
                    success: true,
                    url: dlJson.download_url,
                    name: info.name,
                    referer: shareUrl,
                    headers: { Referer: shareUrl },
                };
            }
        }
    }

    const versionId = info.file_version?.id;
    const repUrl = versionId
        ? buildBoxRepresentationUrl(fileId, versionId, info.representations?.entries, readToken, sharedName)
        : null;
    if (repUrl) {
        return {
            success: true,
            url: repUrl,
            name: info.name,
            referer: shareUrl,
            headers: { Referer: shareUrl },
        };
    }

    return { success: false, error: 'BoxCom: content is not downloadable or streamable' };
}
