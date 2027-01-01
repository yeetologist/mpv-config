import { parseHttpDirectoryHtml } from '../../engines/http_dir_index.ts';
import { getPluginAuth } from '../../lib/cookies.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext, ResolverHeaders } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const MEDIA_RE = /\.(?:mp4|mkv|avi|mov|webm|ts|flv|m4v|m3u8|mp3|flac|m4a|opus|ogg|wav)$/i;

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const auth = getPluginAuth(ctx.entry.id);
    const headers: ResolverHeaders = { 'User-Agent': DEFAULT_USER_AGENT };
    if (auth.user && auth.pass) {
        headers.Authorization = `Basic ${Buffer.from(`${auth.user}:${auth.pass}`).toString('base64')}`;
    }

    try {
        const postResp = await fetchWithTimeout(ctx.url, {
            method: 'POST',
            jar: ctx.jar,
            headers: { ...headers, 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            body: JSON.stringify({ q: '', password: null, page_index: 0 }),
            timeoutMs: 12000,
        });
        if (postResp.ok) {
            const text = await postResp.text();
            if (text.trim().startsWith('{')) {
                const json = schema.read(
                    schema.parse(text),
                    schema.object({
                        data: schema.optional(
                            schema.object({
                                files: schema.optional(
                                    schema.array(
                                        schema.object({
                                            name: schema.optional(schema.text),
                                            mimeType: schema.optional(schema.text),
                                        }),
                                    ),
                                ),
                            }),
                        ),
                    }),
                );
                const base = ctx.url.endsWith('/') ? ctx.url : `${ctx.url}/`;
                const items: CrawlItem[] = [];
                for (const f of json.data?.files ?? []) {
                    if (!f.name || f.mimeType === 'application/vnd.google-apps.folder') continue;
                    if (!MEDIA_RE.test(f.name) && !(f.mimeType || '').startsWith('video/')) continue;
                    items.push({ url: `${base}${encodeURIComponent(f.name)}`, name: f.name });
                }
                if (items.length > 0) {
                    return { success: true, title: ctx.host, items };
                }
            }
        }
    } catch {}

    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!resp.ok) {
        return { success: false, error: `GoogleDriveDirectoryIndexCrawler: HTTP ${resp.status}` };
    }
    const items = parseHttpDirectoryHtml(await resp.text(), resp.url || ctx.url);
    if (items.length === 0) {
        return { success: false, error: 'GoogleDriveDirectoryIndexCrawler: no media files found' };
    }
    return { success: true, title: ctx.host, items };
}
