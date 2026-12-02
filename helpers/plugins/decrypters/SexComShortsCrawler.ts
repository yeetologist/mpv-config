/**
 * SexComShortsCrawler decrypter (shorts.sex.com).
 * Port of JDownloader's decrypter/SexComShortsCrawler.java: the plugin is now only a
 * wrapper for old shorts URLs. It rewrites `/user/video/slug` to the main-site URL
 * `https://www.sex.com/en/shorts/user/video/slug`, which SexComCrawler handles.
 */
// JD-SYNC: decrypter/SexComShortsCrawler.java:65-90 (PATTERN_RELATIVE_SHORT -> sex.com/en/shorts)
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const SHORTS_RE = /\/([\w-]+)\/video\/([\w-]+)/i;

/** Rewritten main-site URL (`SexComShortsCrawler.java:87`). */
export function buildSexComShortsUrl(rawUrl: string): string | null {
    try {
        const url = new URL(rawUrl);
        if (url.hostname.toLowerCase().replace(/^www\./, '') !== 'shorts.sex.com') return null;
        const m = SHORTS_RE.exec(url.pathname);
        return m ? `https://www.sex.com/en/shorts/${m[1]}/video/${m[2]}` : null;
    } catch {
        return null;
    }
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const rewritten = buildSexComShortsUrl(ctx.url);
    if (!rewritten) {
        return { success: false, error: 'SexComShortsCrawler: unsupported shorts URL' };
    }
    return { success: true, title: ctx.entry.id, items: [{ url: rewritten, referer: ctx.url }] };
}
