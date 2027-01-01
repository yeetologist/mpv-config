import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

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
