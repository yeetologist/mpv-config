import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function parseSledujtetoInit(html: string): { id: string; server: string } | null {
    const m = /init\(\s*(\d+)\s*,\s*'(https?:\/\/[^/'\s]+)/.exec(html);
    if (!m) return null;
    return { id: required(m[1]), server: required(m[2]) };
}

export function parseSledujtetoHash(json: string): string | null {
    try {
        const parsed = schema.read(schema.parse(json), schema.object({ hash: schema.optional(schema.unknown) }));
        return typeof parsed.hash === 'string' && parsed.hash ? parsed.hash : null;
    } catch {
        return null;
    }
}

export function buildSledujtetoPlayerUrl(server: string, hash: string): string {
    return `${server}/player/index/sledujteto/${hash}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'SledujtetoCz: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `SledujtetoCz: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*Tento soubor již neexistuje/.test(html)) {
        return { success: false, error: 'SledujtetoCz: video offline or removed' };
    }

    const init = parseSledujtetoInit(html);
    if (!init) {
        return { success: false, error: 'SledujtetoCz: init(<id>, <server>) player config not found' };
    }

    const apiResp = await fetchWithTimeout(`${init.server}/services/add-file-link`, {
        jar: ctx.jar,
        method: 'POST',
        headers: {
            ...headers,
            'Content-Type': 'application/json',
            Origin: new URL(pageUrl).origin,
            Referer: pageUrl,
        },
        body: JSON.stringify({ params: { id: Number(init.id) } }),
        timeoutMs: 15000,
    });
    if (!apiResp.ok) {
        return { success: false, error: `SledujtetoCz: add-file-link HTTP ${apiResp.status}` };
    }

    const hash = parseSledujtetoHash(await apiResp.text());
    if (!hash) {
        return { success: false, error: 'SledujtetoCz: hash missing from add-file-link response' };
    }

    return {
        success: true,
        url: buildSledujtetoPlayerUrl(init.server, hash),
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
