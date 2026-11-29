/**
 * GoogleDriveDirectoryIndex resolver (Cloudflare Workers / GDrive Index mirrors).
 * Port of JDownloader's hoster/GoogleDriveDirectoryIndex.java:
 * Passes direct index file URLs through (with optional cookies/basic auth from .env).
 */
import { getPluginAuth } from '../../lib/cookies.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const auth = getPluginAuth(ctx.entry.id);
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    if (auth.user && auth.pass) {
        headers.Authorization = `Basic ${Buffer.from(`${auth.user}:${auth.pass}`).toString('base64')}`;
    }

    const resp = await fetchWithTimeout(ctx.url, {
        method: 'HEAD',
        jar: ctx.jar,
        headers,
        redirect: 'manual',
        timeoutMs: 12000,
    });

    if (resp.status === 401) {
        return { success: false, error: 'GoogleDriveDirectoryIndex: Basic Auth required', auth_required: true };
    }
    const loc = resp.headers.get('location');
    const finalUrl = loc && resp.status >= 300 && resp.status < 400 ? new URL(loc, ctx.url).toString() : ctx.url;
    const name = decodeURIComponent(ctx.url.split('/').pop()?.split('?')[0] || 'GDrive Index');

    return {
        success: true,
        url: finalUrl,
        name,
        headers: headers.Authorization ? { Authorization: headers.Authorization } : undefined,
    };
}
