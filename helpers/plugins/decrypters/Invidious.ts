/**
 * Invidious decrypter (12 Invidious proxy domains).
 * Port of JDownloader's decrypter/Invidious.java:
 * Rewrites Invidious `/watch?v=<id>` or `/playlist?list=<id>` to canonical YouTube URL
 * with `handoff_ytdl: true` so mpv's yt-dlp handles it natively.
 */
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export function rewriteInvidiousToYoutube(rawUrl: string): string | null {
    try {
        const u = new URL(rawUrl);
        const v = u.searchParams.get('v');
        if (v) return `https://www.youtube.com/watch?v=${encodeURIComponent(v)}`;
        const embedM = /\/(?:embed|vi|shorts)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
        if (embedM) return `https://www.youtube.com/watch?v=${embedM[1]}`;
        const list = u.searchParams.get('list');
        if (list) return `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`;
        return null;
    } catch {
        return null;
    }
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const ytUrl = rewriteInvidiousToYoutube(ctx.url);
    if (!ytUrl) {
        return { success: false, error: 'Invidious: unsupported URL (expected /watch?v= or /playlist?list=)' };
    }
    return {
        success: true,
        is_folder: false,
        url: ytUrl,
        handoff_ytdl: true,
    };
}
