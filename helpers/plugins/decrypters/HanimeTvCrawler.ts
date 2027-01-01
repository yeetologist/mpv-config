import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const HANIME_VIDEO_RE = /\/videos\/hentai\/([a-z0-9\-_]+)/i;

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
