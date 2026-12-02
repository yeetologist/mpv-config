/**
 * Turbovid resolver (turbovid.me).
 * Port of JDownloader's hoster/Turbovid.java: submits the download form, then decodes the
 * obfuscated `split('|')` script. The URL tokens are base-N indices into the pipe array,
 * with the base taken from `',<base>,<n>,'` inside the same script.
 */
// JD-SYNC: hoster/Turbovid.java:60-114 (form POST, pipe split decoder, 5x 11s retry)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { decodeUnicodeEscapes } from '../../lib/unpack.ts';

const OFFLINE_RE = /The file you were looking for could not be found, sorry for any inconvenience|File Not Found/i;
const SCRIPT_RE = /<script type='text\/javascript'>[\s\S]*?split\('\|'\)\)\)/;
const LINK_RE =
    /([A-Za-z0-9]+):\/\/([A-Za-z0-9]+)\.([A-Za-z0-9]+)\.([A-Za-z0-9]+)\.([A-Za-z0-9]+)\/([A-Za-z0-9]+)\/v\.([A-Za-z0-9]+)/;
const REQUIRED_FIELDS = ['op', 'id', 'fname', 'referer', 'hash'];

export interface TurbovidForm {
    action: string;
    fields: Record<string, string>;
}

/** Form with action == page URL and the op/id/fname/referer/hash fields (`Turbovid.java:54-70`). */
export function parseTurbovidForm(html: string): TurbovidForm | null {
    for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const action = /\baction=["']([^"']*)["']/i.exec(fm[1])?.[1] ?? '';
        const fields: Record<string, string> = {};
        for (const inp of fm[2].matchAll(/<input\b([^>]*)>/gi)) {
            const name = /\bname=["']([^"']+)["']/i.exec(inp[1])?.[1];
            if (!name) continue;
            fields[name] = /\bvalue=["']([^"']*)["']/i.exec(inp[1])?.[1] ?? '';
        }
        if (REQUIRED_FIELDS.every((f) => f in fields)) return { action, fields };
    }
    return null;
}

/** Decode the `split('|')` script into the final media URL (`Turbovid.java:87-98, 102-114`). */
export function decodeTurbovidScript(script: string): string | null {
    const link = LINK_RE.exec(script);
    const baseM = /',(\d+),\d+,'/.exec(script);
    if (!link || !baseM) return null;
    const base = Number.parseInt(baseM[1], 10);
    if (!Number.isFinite(base) || base < 2) return null;
    const pieces = script.split('|');
    const decode = (coded: string): string => {
        const index = Number.parseInt(coded, base);
        const value = Number.isFinite(index) ? pieces[index] : undefined;
        return value === undefined || value === '' ? coded : value;
    };
    return [
        `${decode(link[1])}://${decode(link[2])}.${decode(link[3])}.${decode(link[4])}.${decode(link[5])}`,
        `/${decode(link[6])}/v.${decode(link[7])}`,
    ].join('');
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Referer: ctx.url };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'Turbovid: file not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `Turbovid: HTTP ${resp.status}` };
    }
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (OFFLINE_RE.test(html)) {
        return { success: false, error: 'Turbovid: file offline or removed' };
    }

    const form = parseTurbovidForm(html);
    if (!form) {
        return { success: false, error: 'Turbovid: download form not found' };
    }
    const postUrl = new URL(form.fields.id || form.action || pageUrl, pageUrl).toString();
    const body = new URLSearchParams(REQUIRED_FIELDS.map((f) => [f, form.fields[f]] as [string, string])).toString();

    // JD waits 11s before each of 5 attempts (55s total); the 35s helper deadline caps this.
    const waitMs = 11000;
    const attempts = 2;
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (ctx.signal?.aborted) break;
        await Bun.sleep(waitMs);
        const postResp = await fetchWithTimeout(postUrl, {
            method: 'POST',
            jar: ctx.jar,
            headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
            timeoutMs: 10000,
        });
        if (!postResp.ok) continue;
        const decodedPage = decodeUnicodeEscapes(await postResp.text());
        const script = SCRIPT_RE.exec(decodedPage)?.[0];
        if (!script) continue;
        const dllink = decodeTurbovidScript(script);
        if (dllink) {
            return {
                success: true,
                url: dllink,
                referer: pageUrl,
                headers: { Referer: pageUrl },
            };
        }
    }
    return { success: false, error: 'Turbovid: failed to decode download URL' };
}
