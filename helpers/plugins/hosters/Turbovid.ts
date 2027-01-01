import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import { decodeUnicodeEscapes } from '../../lib/unpack.ts';

interface FormFields extends Record<string, string> {
    id?: string;
}

const OFFLINE_RE = /The file you were looking for could not be found, sorry for any inconvenience|File Not Found/i;
const SCRIPT_RE = /<script type='text\/javascript'>[\s\S]*?split\('\|'\)\)\)/;
const LINK_RE =
    /([A-Za-z0-9]+):\/\/([A-Za-z0-9]+)\.([A-Za-z0-9]+)\.([A-Za-z0-9]+)\.([A-Za-z0-9]+)\/([A-Za-z0-9]+)\/v\.([A-Za-z0-9]+)/;
const REQUIRED_FIELDS = ['op', 'id', 'fname', 'referer', 'hash'];

export interface TurbovidForm {
    action: string;
    fields: FormFields;
}

export function parseTurbovidForm(html: string): TurbovidForm | null {
    for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const action = /\baction=["']([^"']*)["']/i.exec(required(fm[1]))?.[1] ?? '';
        const fields: FormFields = {};
        for (const inp of required(fm[2]).matchAll(/<input\b([^>]*)>/gi)) {
            const name = /\bname=["']([^"']+)["']/i.exec(required(inp[1]))?.[1];
            if (!name) continue;
            fields[name] = /\bvalue=["']([^"']*)["']/i.exec(required(inp[1]))?.[1] ?? '';
        }
        if (REQUIRED_FIELDS.every((f) => f in fields)) return { action, fields };
    }
    return null;
}

export function decodeTurbovidScript(script: string): string | null {
    const link = LINK_RE.exec(script);
    const baseM = /',(\d+),\d+,'/.exec(script);
    if (!link || !baseM) return null;
    const base = Number.parseInt(required(baseM[1]), 10);
    if (!Number.isFinite(base) || base < 2) return null;
    const pieces = script.split('|');
    const decode = (coded: string): string => {
        const index = Number.parseInt(coded, base);
        const value = Number.isFinite(index) ? pieces[index] : undefined;
        return value === undefined || value === '' ? coded : value;
    };
    return [
        `${decode(required(link[1]))}://${decode(required(link[2]))}.${decode(required(link[3]))}.${decode(required(link[4]))}.${decode(required(link[5]))}`,
        `/${decode(required(link[6]))}/v.${decode(required(link[7]))}`,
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
    const body = new URLSearchParams(
        REQUIRED_FIELDS.map((f): [string, string] => [f, required(form.fields[f])]),
    ).toString();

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
