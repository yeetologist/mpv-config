/**
 * JavhdComCrawler decrypter (javhd.com).
 * Port of JDownloader's decrypter/JavhdComCrawler.java: the crawler adds the scene page URL as a
 * DownloadLink for the JavhdCom hoster plugin, which resolves the player API / poster images.
 * Our JavhdCom hoster (jd_video_spec) does the same, so the crawler only canonicalises the URL.
 */
// JD-SYNC: decrypter/JavhdComCrawler.java:75-82 (add main URL for hoster plugin)
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

/** Strip query/fragment so the canonical javhd.com scene page reaches the hoster. */
export function buildJavhdSceneUrl(rawUrl: string): string | null {
    try {
        const url = new URL(rawUrl);
        if (!/(?:^|\.)javhd\.com$/i.test(url.hostname)) return null;
        return `${url.origin}${url.pathname}`;
    } catch {
        return null;
    }
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const canonical = buildJavhdSceneUrl(ctx.url);
    if (!canonical) {
        return { success: false, error: 'JavhdComCrawler: unsupported URL' };
    }
    return {
        success: true,
        title: ctx.entry.id,
        items: [{ url: canonical, referer: ctx.url }],
    };
}
