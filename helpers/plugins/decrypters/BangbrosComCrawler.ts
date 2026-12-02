/**
 * BangbrosComCrawler decrypter (bangbros.com trailer pages, no account). Port of JDownloader's
 * decrypter/BangbrosComCrawler.java + the trailer branch of hoster/BangbrosCom.java: the trailer JSON on the page
 * must exist, then the page's videoLink (or trailerx source) is the playable media. Member URLs need an account.
 */
// JD-SYNC: decrypter/BangbrosComCrawler.java:83-103, 135-144, 256-276, 317-328; hoster/BangbrosCom.java:118-133

import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const TRAILER_PATH_RE = /^.+\/video\d+\/[a-z0-9-]+$/;

export function isBangbrosTrailerUrl(url: string): boolean {
    return TRAILER_PATH_RE.test(url);
}

export function extractBangbrosTrailerMedia(html: string): string | undefined {
    const direct = /var\s*?videoLink\s*?=\s*?'(http[^<>"']+)';/i.exec(html)?.[1];
    if (direct) return direct;
    const source = /<source src="(?:https?:)?(\/\/[^<>"]+\/trailerx\/[^<>"]+)" type='video\/mp4' \/>/i.exec(html)?.[1];
    return source ? `https:${source}` : undefined;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const pageUrl = ctx.url.replace('bangbrothers.com/', 'bangbros.com/');
    if (!isBangbrosTrailerUrl(pageUrl)) {
        return { success: false, error: 'BangbrosComCrawler: account required for this URL type', auth_required: true };
    }
    const resp = await fetchWithTimeout(pageUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok || !resp.url.includes('/video')) return { success: false, error: 'BangbrosComCrawler: offline' };
    const html = await resp.text();
    const rawTitle = /class="vdo-hdd1">([^<>"]+)</.exec(html)?.[1] ?? /class="desTxt-hed">([^<>"]+)</.exec(html)?.[1];
    const title = rawTitle ? unescapeHtml(rawTitle).trim() : undefined;
    if (!/class="pBtn overlay-trailer-opener" data-shoot="\{/i.test(html)) {
        if (/<div>\s*Unlock Video Now/i.test(html)) {
            return { success: false, error: 'BangbrosComCrawler: account required', auth_required: true };
        }
        return { success: false, error: 'BangbrosComCrawler: no trailer found' };
    }
    const media = extractBangbrosTrailerMedia(html);
    if (!media) return { success: false, error: 'BangbrosComCrawler: trailer media not found' };
    return {
        success: true,
        title,
        items: [{ url: media, name: title ? `${title}.mp4` : undefined, referer: resp.url || pageUrl }],
    };
}
