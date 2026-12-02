/**
 * GoogleDrive resolver (drive.google.com, docs.google.com, drive.usercontent.google.com).
 * Port of JDownloader's hoster/GoogleDrive.java:
 * Extracts file ID and constructs direct download URL via `drive.usercontent.google.com/download`
 * with `confirm=t` virus-scan bypass (plus optional cookies from cookies.txt for private files).
 */
import { extractPageTitle } from '../../engines/generic_media.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractGDriveFileId(rawUrl: string): string | null {
    for (const re of [/\/file\/d\/([A-Za-z0-9_-]{15,})/, /[?&]id=([A-Za-z0-9_-]{15,})/, /\/d\/([A-Za-z0-9_-]{15,})/]) {
        const m = re.exec(rawUrl);
        if (m) return m[1];
    }
    return null;
}

/** JD-SYNC: hoster/GoogleDrive.java:1101-1104 - `resourcekey` must be forwarded for key-shared files. */
export function extractGDriveResourceKey(rawUrl: string): string | null {
    const m = /[?&]resourcekey=([A-Za-z0-9_-]+)/.exec(rawUrl);
    return m ? m[1] : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fileId = extractGDriveFileId(ctx.url);
    if (!fileId) {
        return { success: false, error: 'GoogleDrive: unable to extract file ID from URL' };
    }

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resourceKey = extractGDriveResourceKey(ctx.url);
    const keyParam = resourceKey ? `&resourcekey=${encodeURIComponent(resourceKey)}` : '';
    const dlUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t${keyParam}`;

    // Probe with HEAD/manual redirect to detect HTML confirm/quota pages vs direct stream
    const probe = await fetchWithTimeout(dlUrl, {
        method: 'GET',
        jar: ctx.jar,
        headers: { ...headers, Range: 'bytes=0-1023' },
        redirect: 'manual',
        timeoutMs: 15000,
    });

    const loc = probe.headers.get('location');
    if (loc && probe.status >= 300 && probe.status < 400) {
        const target = new URL(loc, dlUrl).toString();
        if (!target.includes('accounts.google.com')) {
            return {
                success: true,
                url: target,
                name: fileId,
                headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
            };
        }
        return { success: false, error: 'GoogleDrive: file requires Google account cookies', auth_required: true };
    }

    const ctype = probe.headers.get('content-type') || '';
    if (probe.ok && !ctype.includes('text/html')) {
        const cd = probe.headers.get('content-disposition') || '';
        const fnM = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
        return {
            success: true,
            url: dlUrl,
            name: fnM ? decodeURIComponent(fnM[1]) : fileId,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
        };
    }

    const html = await probe.text();
    if (/too many users have viewed or downloaded|quota exceeded/i.test(html)) {
        return { success: false, error: 'GoogleDrive: download quota exceeded for this file' };
    }

    // Parse virus-scan confirm form (uuid + confirm hidden inputs)
    const uuidM = /name=["']uuid["'][^>]*value=["']([^"']+)["']/i.exec(html);
    if (uuidM) {
        const confirmUrl = `${dlUrl}&uuid=${encodeURIComponent(unescapeHtml(uuidM[1]))}`;
        return {
            success: true,
            url: confirmUrl,
            name: extractPageTitle(html) || fileId,
            headers: ctx.jar.size > 0 ? { Cookie: ctx.jar.toHeader() } : undefined,
        };
    }

    return { success: false, error: `GoogleDrive: unable to unlock file (HTTP ${probe.status})` };
}
