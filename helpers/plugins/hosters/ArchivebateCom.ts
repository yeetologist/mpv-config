/**
 * ArchivebateCom resolver (archivebate.com). Port of JDownloader's hoster/ArchivebateCom.java: the watch page is
 * checked for offline markers, then the HLS source is read from the /embed/<id> page (not the URL the user gave).
 */
// JD-SYNC: hoster/ArchivebateCom.java:98-137

import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const DELETED_RE = />\s*This video has been deleted/i;

export function archivebateIds(url: string): { origin: string; fid: string } | undefined {
    const fid = /\/(?:embed|watch)\/(\d+)/i.exec(url)?.[1];
    return fid ? { origin: new URL(url).origin, fid } : undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const ids = archivebateIds(ctx.url);
    if (!ids) return { success: false, error: 'ArchivebateCom: unsupported URL' };
    const watch = await fetchWithTimeout(`${ids.origin}/watch/${ids.fid}`, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (watch.status === 404) return { success: false, error: 'ArchivebateCom: video not found (HTTP 404)' };
    if (DELETED_RE.test(await watch.text())) return { success: false, error: 'ArchivebateCom: video deleted' };
    return resolveVideoSpec({ ...ctx, url: `${ids.origin}/embed/${ids.fid}` });
}
