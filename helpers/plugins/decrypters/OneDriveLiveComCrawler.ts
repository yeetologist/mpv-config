/**
 * OneDriveLiveComCrawler decrypter (onedrive.live.com / 1drv.ms shared folders).
 * Port of JDownloader's decrypter/OneDriveLiveComCrawler.java:
 * Queries OneDrive Shares API `/root?expand=children` -> direct `@content.downloadUrl` items.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';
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

    const json = (await resp.json()) as {
        name?: string;
        '@content.downloadUrl'?: string;
        children?: Array<{ name?: string; '@content.downloadUrl'?: string; webUrl?: string }>;
    };
    const items: CrawlItem[] = [];
    for (const child of json.children ?? []) {
        const u = child['@content.downloadUrl'] || child.webUrl;
        if (u) items.push({ url: u, name: child.name });
    }
    if (items.length === 0 && json['@content.downloadUrl']) {
        items.push({ url: json['@content.downloadUrl'], name: json.name });
    }

    if (items.length === 0) {
        return { success: false, error: 'OneDriveLiveComCrawler: no files found in shared folder' };
    }
    return { success: true, title: json.name || 'OneDrive Folder', items };
}
