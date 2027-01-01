import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const shareM = /\/s\/([a-z0-9]+)/i.exec(ctx.url);
    if (!shareM) {
        return { success: false, error: 'BoxComCrawler: expected /s/<shareKey> URL' };
    }

    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `BoxComCrawler: HTTP ${resp.status}` };
    }

    const html = await resp.text();
    const title = extractPageTitle(html) || 'Box Folder';
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    for (const m of html.matchAll(/"typedID"\s*:\s*"f_(\d+)"[^}]{0,240}?"name"\s*:\s*"([^"]+)"/g)) {
        const fid = required(m[1]);
        if (seen.has(fid)) continue;
        seen.add(fid);
        items.push(
            compact({
                url: `https://app.box.com/index.php?rm=box_download_shared_file&shared_name=${encodeURIComponent(required(shareM[1]))}&file_id=f_${fid}`,
                name: m[2],
                referer: ctx.url,
            }),
        );
    }

    if (items.length === 0) {
        return { success: false, error: 'BoxComCrawler: no files found in shared folder' };
    }
    return { success: true, title, items };
}
