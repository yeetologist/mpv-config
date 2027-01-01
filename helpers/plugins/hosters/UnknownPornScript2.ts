import { extractMediaCandidates, extractPageTitle, resolveGenericMedia } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.ok) {
        const pageUrl = resp.url || ctx.url;
        const html = await resp.text();
        const title = extractPageTitle(html);

        const pushMatches = Array.from(html.matchAll(/urls\.push\(\s*\{([^}]+)\}\s*\)/gi));
        for (const m of pushMatches) {
            const urlM = /(?:url|file|src)\s*:\s*["'](https?:\/\/[^"']+)["']/i.exec(required(m[1]));
            if (urlM) {
                return compact({
                    success: true,
                    url: urlM[1],
                    name: title,
                    referer: pageUrl,
                    headers: { Referer: pageUrl },
                });
            }
        }

        const cands = extractMediaCandidates(html, pageUrl);
        if (cands.length > 0) {
            return compact({
                success: true,
                url: required(cands[0]).url,
                name: title,
                referer: pageUrl,
                headers: { Referer: pageUrl },
            });
        }
    }
    return resolveGenericMedia(ctx, { allowPlaywright: true });
}
