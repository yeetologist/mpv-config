/**
 * LarhuCom resolver (larhu.website; dead: larhu.com).
 * Port of JDownloader's hoster/LarhuCom.java: /play.php?id=<fuid> is treated as an embed URL and
 * JD always rebuilds it as /embed-<fuid>.html (buildURLPath/getURLType, lines 139-164). The shared
 * XFS engine cannot derive the fuid from that query string, so normalize it and delegate.
 */
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** JD-SYNC hoster/LarhuCom.java:78,139-164 - /play.php?id=<12 alnum> -> /embed-<fuid>.html. */
export function normalizeLarhuUrl(rawUrl: string): string {
    try {
        const u = new URL(rawUrl);
        const m = /\/play\.php\?id=([a-z0-9]{12})(?:[&#]|$)/i.exec(u.pathname + u.search);
        return m ? `${u.origin}/embed-${m[1]}.html` : rawUrl;
    } catch {
        return rawUrl;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = normalizeLarhuUrl(ctx.url);
    return resolveXfs(url === ctx.url ? ctx : { ...ctx, url });
}
