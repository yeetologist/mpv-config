import { extractPageTitle } from '../../engines/generic_media.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function parseKrakenfilesForm(html: string): { hash: string; token: string } | null {
    const hashM =
        /data-file-hash=["']([a-z0-9]+)["']/i.exec(html) ?? /action=["'][^"']*\/download\/([a-z0-9]+)["']/i.exec(html);
    const tokenM =
        /name=["']token["'][^>]*value=["']([^"']+)["']/i.exec(html) ??
        /value=["']([^"']+)["'][^>]*name=["']token["']/i.exec(html);
    if (!hashM || !tokenM) return null;
    return { hash: required(hashM[1]), token: required(tokenM[1]) };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'KrakenfilesCom: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `KrakenfilesCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const form = parseKrakenfilesForm(html);
    if (!form) {
        return { success: false, error: 'KrakenfilesCom: download token not found' };
    }

    const postResp = await fetchWithTimeout(`https://krakenfiles.com/download/${form.hash}`, {
        method: 'POST',
        jar: ctx.jar,
        headers: {
            ...headers,
            hash: form.hash,
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: pageUrl,
        },
        body: new URLSearchParams({ token: form.token }).toString(),
        timeoutMs: 15000,
    });
    if (!postResp.ok) {
        return { success: false, error: `KrakenfilesCom: download POST HTTP ${postResp.status}` };
    }

    const json = schema.read(
        await schema.response(postResp),
        schema.object({ status: schema.optional(schema.text), url: schema.optional(schema.text) }),
    );
    if (json.status === 'ok' && json.url) {
        return compact({
            success: true,
            url: json.url,
            name: title,
            referer: pageUrl,
            headers: { Referer: pageUrl },
        });
    }

    return { success: false, error: 'KrakenfilesCom: JSON response did not include download URL' };
}
