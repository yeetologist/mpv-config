import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function extractPorn3dxEmbeds(html: string): string[] {
    const delivery = [...html.matchAll(/(https?:\/\/iframe\.mediadelivery\.net\/embed\/[^"]+)"/g)].map((m) =>
        required(m[1]),
    );
    if (delivery.length > 0) return [...new Set(delivery)];
    const embed = /(https?:\/\/[^/]+\/videos\/embed\/[a-f0-9-]+)/.exec(html)?.[1];
    return embed ? [embed] : [];
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) return { success: false, error: 'Porn3dxComCrawler: post not found (HTTP 404)' };
    if (!resp.ok) return { success: false, error: `Porn3dxComCrawler: HTTP ${resp.status}` };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const embeds = extractPorn3dxEmbeds(html).filter((u) => new URL(u).hostname.replace(/^www\./, '') !== ctx.host);
    if (embeds.length === 0) return { success: false, error: 'Porn3dxComCrawler: no video embed found' };
    const postId = /\/post\/(\d+)/.exec(ctx.url)?.[1];
    const titleSlug = new RegExp(`/post/${postId}/([a-z0-9-_]+)`, 'i').exec(html)?.[1];
    const authorSlug =
        /href="https?:\/\/[^/]+\/tag\/([^"]+)" class="tag-artist"[^>]*>/.exec(html)?.[1] ??
        /class="avatar-link" href="https?:\/\/[^/]+\/([^/"]+)"/.exec(html)?.[1];
    const title = authorSlug && titleSlug ? `${authorSlug} - ${titleSlug}` : titleSlug;
    const items: CrawlItem[] = embeds.map((url) => ({ url, referer: pageUrl }));
    return compact({ success: true, title, items });
}
