/**
 * YouWatchOrg resolver (youwatch.org).
 * Port of JDownloader's hoster/YouWatchOrg.java:132-135: `websiteSupportsHTTPS()` returns false,
 * so JD always builds plain-http URLs for this host. Everything else (embed page, XFS forms,
 * media extraction) stays in the shared XFilesharingPro engine.
 */
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC hoster/YouWatchOrg.java:132-135 - websiteSupportsHTTPS() == false. */
export function normalizeYouWatchUrl(raw: string): string {
    try {
        const url = new URL(raw);
        url.protocol = 'http:';
        if (url.port === '443') url.port = '';
        return url.toString();
    } catch {
        return raw;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = normalizeYouWatchUrl(ctx.url);
    return resolveXfs(url === ctx.url ? ctx : { ...ctx, url });
}
