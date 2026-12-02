/**
 * WebmshareCom resolver (webmshare.com).
 * Port of JDownloader's hoster/WebmshareCom.java:95-167: the page may carry an
 * `id="is_adult"` confirmation form which has to be submitted; after that the direct
 * file URL is always https://<host>/download-webm/<fid>.
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface MatureForm {
    action: string;
    fields: Record<string, string>;
}

export function extractWebmshareFid(url: string): string | null {
    return /\/([A-Za-z0-9]+)(?:[?#]|$)/.exec(url)?.[1] ?? null;
}

/** JD-SYNC: WebmshareCom.java:104-109 getFormbyProperty("id", "is_adult") + submitForm */
export function extractMatureForm(html: string): MatureForm | null {
    const start = /<form[^>]*id=["']is_adult["'][^>]*>/i.exec(html);
    if (!start) return null;
    const tag = start[0];
    const action = /action=["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
    const end = html.indexOf('</form>', start.index);
    const block = html.slice(start.index, end === -1 ? undefined : end);
    const fields: Record<string, string> = {};
    for (const m of block.matchAll(/<input[^>]*>/gi)) {
        const name = /\bname=["']([^"']+)["']/i.exec(m[0])?.[1];
        if (!name) continue;
        fields[name] = /\bvalue=["']([^"']*)["']/i.exec(m[0])?.[1] ?? '';
    }
    return { action, fields };
}

/** JD-SYNC: WebmshareCom.java:165-167 getDirectURL */
export function buildWebmshareDirectUrl(pageUrl: string, fid: string): string {
    return `${new URL(pageUrl).origin}/download-webm/${fid}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractWebmshareFid(ctx.url);
    if (!fid) return { success: false, error: 'WebmshareCom: file id not found in URL' };

    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const page = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (page.status === 404) return { success: false, error: 'WebmshareCom: file not found (HTTP 404)' };
    if (!page.ok) return { success: false, error: `WebmshareCom: HTTP ${page.status}` };

    let pageUrl = page.url || ctx.url;
    let html = await page.text();

    const form = extractMatureForm(html);
    if (form) {
        const formUrl = new URL(form.action || pageUrl, pageUrl).toString();
        const body = new URLSearchParams(form.fields).toString();
        const confirmed = await fetchWithTimeout(formUrl, {
            jar: ctx.jar,
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Referer: pageUrl },
            body,
            timeoutMs: 15000,
        });
        if (!confirmed.ok) return { success: false, error: `WebmshareCom: adult form HTTP ${confirmed.status}` };
        pageUrl = confirmed.url || pageUrl;
        html = await confirmed.text();
    }

    const isVideoContent = new RegExp(`report_id\\s*:\\s*'${fid}'|/play/${fid}`).test(html);
    if (!isVideoContent) return { success: false, error: 'WebmshareCom: file not found (not video content)' };

    const url = buildWebmshareDirectUrl(pageUrl, fid);
    return { success: true, url, name: `${fid}.webm`, referer: pageUrl, headers: { Referer: pageUrl } };
}
