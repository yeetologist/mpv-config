import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export function xiaoshenkeRedirect(url: string): string | null {
    const m = /\/video(h|videotr|x)\/([a-f0-9]+)/i.exec(url);
    if (!m) return null;
    const type = required(m[1]).toLowerCase();
    const id = m[2];
    if (type === 'h') return `https://mydaddy.cc/video/${id}/`;
    if (type === 'videotr') return `https://www.porntrex.com/embed/${id}`;
    return `https://sxyprn.com/post/${id}.html`;
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const target = xiaoshenkeRedirect(ctx.url);
    if (!target) return { success: false, error: 'XiaoshenkeNetCrawler: unsupported URL' };
    return { success: true, items: [{ url: target, referer: ctx.url }] };
}
