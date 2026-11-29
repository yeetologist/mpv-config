/**
 * KoofrNetFolder decrypter (koofr.net, k00.fr, koofr.eu folders).
 * Port of JDownloader's decrypter/KoofrNetFolder.java:
 * Queries `/api/v2/public/links/<uuid>/bundle` -> emits direct content URLs for all files.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `KoofrNetFolder: HTTP ${resp.status}` };
    }

    const finalUrl = resp.url || ctx.url;
    const idM = /\/links\/([a-f0-9-]{8,})/i.exec(finalUrl);
    if (!idM) {
        return { success: false, error: 'KoofrNetFolder: public link UUID not found' };
    }

    const origin = new URL(finalUrl).origin;
    const bundleResp = await fetchWithTimeout(`${origin}/api/v2/public/links/${idM[1]}/bundle`, {
        jar: ctx.jar,
        headers: { ...headers, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (!bundleResp.ok) {
        return { success: false, error: `KoofrNetFolder: bundle API HTTP ${bundleResp.status}` };
    }

    const json = (await bundleResp.json()) as {
        link?: { name?: string; hasPassword?: boolean };
        files?: Array<{ name?: string; type?: string }>;
        file?: { name?: string; type?: string };
    };
    if (json.link?.hasPassword) {
        return { success: false, error: 'KoofrNetFolder: folder is password protected', password_required: true };
    }

    const items: CrawlItem[] = [];
    for (const f of json.files ?? []) {
        if (!f.name || f.type === 'dir') continue;
        items.push({
            url: `${origin}/content/links/${idM[1]}/files/get/${encodeURIComponent(f.name)}?path=${encodeURIComponent(`/${f.name}`)}`,
            name: f.name,
            referer: finalUrl,
        });
    }
    if (items.length === 0 && json.file?.name) {
        items.push({
            url: `${origin}/content/links/${idM[1]}/files/get/${encodeURIComponent(json.file.name)}?path=%2F`,
            name: json.file.name,
            referer: finalUrl,
        });
    }

    if (items.length === 0) {
        return { success: false, error: 'KoofrNetFolder: no files found in bundle' };
    }
    return { success: true, title: json.link?.name || 'Koofr Folder', items };
}
