import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import { getPluginSpec, runSpecRegexes } from '../../lib/spec_loader.ts';

const CONTENT_RE = /\/(photo|video)\/id-([a-f0-9]+)\.html/i;

export function xchinaPhotoUrls(html: string): string[] {
    const out = new Set<string>();
    for (const m of html.matchAll(/(https?:\/\/img\.[^<>"']+)/gi)) {
        out.add(required(m[1]).replace(/_600x0\.jpg$/, '.jpg'));
    }
    return [...out];
}

export function xchinaHlsUrl(html: string, pageUrl: string): string | null {
    return runSpecRegexes(html, getPluginSpec('hoster', 'XChinaCo').regexes, pageUrl)[0] ?? null;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const m = CONTENT_RE.exec(ctx.url);
    if (!m) return { success: false, error: 'XChinaCoCrawler: unsupported URL' };
    const type = required(m[1]).toLowerCase();
    const id = m[2];
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'XChinaCoCrawler: page not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `XChinaCoCrawler: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();

    if (type === 'photo') {
        const pageTitle = /<title>([^<]+)<\/title>/i.exec(html)?.[1];
        const items: CrawlItem[] = xchinaPhotoUrls(html).map((url) => ({ url, referer: pageUrl }));
        if (items.length === 0) return { success: false, error: 'XChinaCoCrawler: no images found' };
        return compact({ success: true, title: pageTitle ? unescapeHtml(pageTitle).trim() : id, items });
    }

    const hls = xchinaHlsUrl(html, pageUrl);
    if (!hls) return { success: false, error: 'XChinaCoCrawler: failed to find final downloadurl' };
    const ogTitle = /property="og:title" content="([^"]+)"/i.exec(html)?.[1];
    const title = ogTitle ? unescapeHtml(ogTitle).trim() : undefined;
    return compact({ success: true, title, url: hls, name: title, referer: pageUrl, headers: { Referer: pageUrl } });
}
