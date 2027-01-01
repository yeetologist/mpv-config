import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { encodeOneDriveShareToken } from '../hosters/OneDriveLiveCom.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const shareToken = encodeOneDriveShareToken(ctx.url);
    const resp = await fetchWithTimeout(`https://api.onedrive.com/v1.0/shares/${shareToken}/root?expand=children`, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'application/json',
            Prefer: 'redeemSharingLinkIfNecessary',
        },
        timeoutMs: 15000,
    });
    if (!resp.ok) {
        return { success: false, error: `OneDriveLiveComCrawler: API HTTP ${resp.status}` };
    }

    const json = schema.read(
        await schema.response(resp),
        schema.object({
            name: schema.optional(schema.text),
            '@content.downloadUrl': schema.optional(schema.text),
            children: schema.optional(
                schema.array(
                    schema.object({
                        name: schema.optional(schema.text),
                        '@content.downloadUrl': schema.optional(schema.text),
                        webUrl: schema.optional(schema.text),
                    }),
                ),
            ),
        }),
    );
    const items: CrawlItem[] = [];
    for (const child of json.children ?? []) {
        const u = child['@content.downloadUrl'] || child.webUrl;
        if (u) items.push(compact({ url: u, name: child.name }));
    }
    if (items.length === 0 && json['@content.downloadUrl']) {
        items.push(compact({ url: json['@content.downloadUrl'], name: json.name }));
    }

    if (items.length === 0) {
        return { success: false, error: 'OneDriveLiveComCrawler: no files found in shared folder' };
    }
    return { success: true, title: json.name || 'OneDrive Folder', items };
}
