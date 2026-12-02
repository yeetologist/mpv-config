/**
 * File4GoCom resolver (file4go.net / file4go.com).
 * Port of JDownloader's hoster/File4GoCom.java: the free page exposes a
 * "CRIAR DOWNLOAD" (or `/getdownload`) form; JD submits it and reads the final
 * download anchor from the response.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface File4GoForm {
    action: string;
    method: string;
    fields: Record<string, string>;
}

export function parseFile4GoForm(html: string, baseUrl: string): File4GoForm | null {
    for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
        const attrs = match[1];
        const body = match[2];
        if (!/CRIAR DOWNLOAD|getdownload/i.test(`${attrs} ${body}`)) continue;

        const action = /action\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
        const method = /method\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'GET';
        const fields: Record<string, string> = {};
        for (const input of body.matchAll(/<input\b([^>]*)>/gi)) {
            const inputAttrs = input[1];
            const name = /name\s*=\s*["']([^"']+)["']/i.exec(inputAttrs)?.[1];
            if (!name) continue;
            fields[name] = /value\s*=\s*["']([^"']*)["']/i.exec(inputAttrs)?.[1] ?? '';
        }
        return {
            action: action ? new URL(action, baseUrl).toString() : baseUrl,
            method: method.toUpperCase(),
            fields,
        };
    }
    return null;
}

export function parseFile4GoDllink(html: string): string | null {
    return (
        /href="(https?:\/\/[^"]+)">\s*Download/i.exec(html)?.[1] ??
        /class\s*=\s*"novobotao download"[^>]*href\s*=\s*"([^"]+)">/i.exec(html)?.[1] ??
        null
    );
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const contentUrl = ctx.url.replace(/^https?:\/\/[^/]+/i, 'https://file4go.net');
    ctx.jar.set('animesonline', '1');
    ctx.jar.set('musicasab', '1');
    ctx.jar.set('poup', '1');
    ctx.jar.set('noadvtday', '0');
    ctx.jar.set('hellpopab', '1');

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(contentUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) {
        return { success: false, error: 'File4GoCom: file not found (HTTP 404)' };
    }
    if (!page.ok) {
        return { success: false, error: `File4GoCom: HTTP ${page.status}` };
    }

    const pageUrl = page.url || contentUrl;
    let html = await page.text();
    if (/404 ARQUIVO N.O ENCOTRADO|Arquivo Temporariamente Indisponivel|ARQUIVO DELATADO|REMOVED DMCA/i.test(html)) {
        return { success: false, error: 'File4GoCom: file offline or removed' };
    }

    let dllink = parseFile4GoDllink(html);
    if (!dllink) {
        const form = parseFile4GoForm(html, pageUrl);
        if (!form) {
            return { success: false, error: 'File4GoCom: download form not found' };
        }
        const query = new URLSearchParams(form.fields).toString();
        const submitUrl =
            form.method === 'POST' ? form.action : `${form.action}${form.action.includes('?') ? '&' : '?'}${query}`;
        const submitted = await fetchWithTimeout(submitUrl, {
            jar: ctx.jar,
            method: form.method,
            headers: {
                ...headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: pageUrl,
            },
            body: form.method === 'POST' ? query : undefined,
            timeoutMs: 15000,
        });
        if (!submitted.ok) {
            return { success: false, error: `File4GoCom: form submit HTTP ${submitted.status}` };
        }
        html = await submitted.text();
        if (/REMOVED DMCA!/i.test(html)) {
            return { success: false, error: 'File4GoCom: file removed (DMCA)' };
        }
        dllink = parseFile4GoDllink(html);
    }

    if (!dllink) {
        return { success: false, error: 'File4GoCom: final download link not found' };
    }
    return { success: true, url: dllink, referer: pageUrl, headers: { Referer: pageUrl } };
}
