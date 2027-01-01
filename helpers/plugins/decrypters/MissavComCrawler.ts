import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const MISSAV_DOMAINS = ['missav.ws', 'missav.com', 'missavtv.com'];
const MISSAV_ID_RE = /\/(?:dm\d+\/)?[a-z]{2}\/([A-Za-z0-9-]+)/;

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
