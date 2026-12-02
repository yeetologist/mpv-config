/**
 * MissavComCrawler decrypter (missav.ws, missav.com, missavtv.com).
 * Port of JDownloader's decrypter/MissavComCrawler.java: JD always adds the self-hosted
 * `/en/<contentID>` page as a DownloadLink for the MissavCom hoster before any external mirrors.
 * Our MissavCom hoster already extracts the surrit.com playlist, so the crawler only emits that
 * canonical self-hosted page (never its own input URL, avoiding a decrypter loop).
 */
// JD-SYNC: decrypter/MissavComCrawler.java:79-89 (canonical /en/<id> self-hosted item)
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const MISSAV_DOMAINS = ['missav.ws', 'missav.com', 'missavtv.com'];
const MISSAV_ID_RE = /\/(?:dm\d+\/)?[a-z]{2}\/([A-Za-z0-9-]+)/;

/** Canonical `https://<host>/en/<contentID>` URL (MissavComCrawler.java:74-83). */
export function buildMissavCanonicalUrl(rawUrl: string): string | null {
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.toLowerCase().replace(/^www\./, '');
        if (!MISSAV_DOMAINS.includes(host)) return null;
        const m = MISSAV_ID_RE.exec(url.pathname);
        return m ? `https://${host}/en/${m[1]}` : null;
    } catch {
        return null;
    }
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const canonical = buildMissavCanonicalUrl(ctx.url);
    if (!canonical) {
        return { success: false, error: 'MissavComCrawler: unsupported URL' };
    }
    return {
        success: true,
        title: ctx.entry.id,
        items: [{ url: canonical, referer: ctx.url }],
    };
}
