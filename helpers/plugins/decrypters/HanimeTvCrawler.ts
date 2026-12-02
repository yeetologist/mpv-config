/**
 * HanimeTvCrawler decrypter (hanime.tv).
 * Port of JDownloader's decrypter/HanimeTvCrawler.java. JD performs a signed AES-256-GCM handshake
 * against https://auth.hanime.tv/api/v11/handshake and returns short-lived HLS playlists.
 * Our standalone HanimeTv hoster already resolves those playlists for a video page, so this crawler
 * canonicalises the video URL and hands it to that hoster instead of duplicating the crypto.
 */
// JD-SYNC: decrypter/HanimeTvCrawler.java:121-223 (slug -> signed handshake -> HLS sources)
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const HANIME_VIDEO_RE = /\/videos\/hentai\/([a-z0-9\-_]+)/i;

/** Canonical `https://hanime.tv/videos/hentai/<slug>` URL (HanimeTvCrawler.java:111-123). */
export function buildHanimeVideoUrl(rawUrl: string): string | null {
    const m = HANIME_VIDEO_RE.exec(rawUrl);
    return m ? `https://hanime.tv/videos/hentai/${m[1]}` : null;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const canonical = buildHanimeVideoUrl(ctx.url);
    if (!canonical) {
        return { success: false, error: 'HanimeTvCrawler: unsupported URL' };
    }
    return {
        success: true,
        title: ctx.entry.id,
        items: [{ url: canonical, referer: 'https://hanime.tv/' }],
    };
}
