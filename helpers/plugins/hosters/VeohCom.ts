/**
 * VeohCom resolver (veoh.com/watch/<permalink>).
 * Port of JDownloader's hoster/VeohCom.java:171-182,471-512: the new
 * `/watch/getVideo/<permalink>` JSON is the free path; play its `HQ` URL,
 * falling back to `Regular`. The legacy encrypted `/rest/v2/execute.xml`
 * path cannot be played by a media player and is not reproduced.
 * JD-SYNC: hoster/VeohCom.java:171-182,469-512
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractVeohPermalink(url: string): string | null {
    return /watch\/([A-Za-z0-9]+)/.exec(url)?.[1] ?? null;
}

export function parseVeohVideoJson(
    json: string,
): { url: string | null; title: string | null; offline: boolean } | null {
    let parsed: { HQ?: unknown; Regular?: unknown; title?: unknown; error?: unknown };
    try {
        parsed = JSON.parse(json) as typeof parsed;
    } catch {
        return null;
    }
    const error = parsed.error;
    const offline = error !== undefined && error !== null && error !== 'null';
    const url =
        typeof parsed.HQ === 'string' && parsed.HQ
            ? parsed.HQ
            : typeof parsed.Regular === 'string' && parsed.Regular
              ? parsed.Regular
              : null;
    return { url, title: typeof parsed.title === 'string' ? parsed.title : null, offline };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractVeohPermalink(ctx.url);
    if (!fid) {
        return { success: false, error: 'VeohCom: permalink not found in URL' };
    }

    ctx.jar.set('confirmedAdult', 'true');
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(`https://www.veoh.com/watch/getVideo/${fid}`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'VeohCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `VeohCom: HTTP ${resp.status}` };
    }

    const info = parseVeohVideoJson(await resp.text());
    if (!info) {
        return { success: false, error: 'VeohCom: invalid getVideo JSON' };
    }
    if (info.offline) {
        return { success: false, error: 'VeohCom: video offline or removed' };
    }
    if (!info.url) {
        return { success: false, error: 'VeohCom: no HQ/Regular URL (legacy encrypted stream)' };
    }

    return {
        success: true,
        url: info.url,
        name: info.title ?? undefined,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
