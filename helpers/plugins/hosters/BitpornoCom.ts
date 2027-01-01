import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const HOST = 'https://www.bitporno.to';

function parseLooseJson(raw: string): unknown {
    try {
        return schema.parse(raw);
    } catch {
        return schema.parse(raw.replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/'/g, '"'));
    }
}

export function pickBitpornoSourcesJson(html: string, preferred = 'Source'): string | null {
    const raw = /sources"?[\t\n\r ]*?:[\t\n\r ]*?(\[.*?\])/.exec(html)?.[1];
    if (!raw) return null;
    let entries: unknown;
    try {
        entries = parseLooseJson(raw);
    } catch {
        return null;
    }
    let best: string | null = null;
    let bestValue = 0;
    const source = schema.object({ label: schema.text, file: schema.text });
    for (const { label, file } of schema.validItems(entries, source)) {
        if (!label || !file) continue;
        if (label.toLowerCase() === preferred.toLowerCase()) return file;
        const value = label.includes('Source') ? 100000 : Number.parseInt(/(\d+)p?/.exec(label)?.[1] ?? '0', 10);
        if (value > bestValue) {
            bestValue = value;
            best = file;
        }
    }
    return best;
}

export function pickBitpornoSourceTags(html: string): string | null {
    let dllink: string | null = null;
    let best = 0;
    for (const tag of html.match(/<source .*?\/\s*>/g) ?? []) {
        const src = /src=("|')(.*?)\1/.exec(tag)?.[2];
        if (!src) return null;
        const q = /data-res=("|')(\d+)p?\1/.exec(tag)?.[2];
        if (q && best < Number.parseInt(q, 10)) {
            best = Number.parseInt(q, 10);
            dllink = src;
        }
        if (!q && tag.includes('data-res="Source File"')) dllink = src;
    }
    return dllink;
}

export function bitpornoFormRequest(
    html: string,
    pageUrl: string,
): { url: URL; method: string; params: URLSearchParams } | null {
    const form = /<form\b([^>]*)>([\s\S]*?)<\/form>/i.exec(html);
    if (!form) return null;
    const action = /action=["']([^"']*)["']/i.exec(form[1] ?? '')?.[1] ?? '';
    const method = (/method=["']([^"']*)["']/i.exec(form[1] ?? '')?.[1] ?? 'get').toLowerCase();
    const params = new URLSearchParams();
    for (const input of (form[2] ?? '').match(/<input\b[^>]*>/gi) ?? []) {
        const name = /name=["']([^"']*)["']/i.exec(input)?.[1];
        if (!name) continue;
        params.set(name, unescapeHtml(/value=["']([^"']*)["']/i.exec(input)?.[1] ?? ''));
        if (name === 'confirm' && /type=["']image["']/i.test(input)) {
            params.set('confirm.x', '62');
            params.set('confirm.y', '70');
        }
    }
    return { url: new URL(action, pageUrl), method, params };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /(?:\?v=|v\/|embed\/)([A-Za-z0-9]+)/.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'BitpornoCom: no video id in URL' };

    const main = await fetchWithTimeout(`${HOST}/?v=${fid}`, { jar: ctx.jar, timeoutMs: 15000 });
    if (main.status === 403 || main.status === 404) {
        return { success: false, error: 'BitpornoCom: video not found' };
    }
    const mainHtml = await main.text();
    if (/>\s*This video is still in encoding progress/i.test(mainHtml)) {
        return { success: false, error: 'BitpornoCom: still in encoding, try again later' };
    }
    const title = /<title>(.*?)<\/title>/.exec(mainHtml)?.[1];

    const embedReq = await fetchWithTimeout(`${HOST}/embed/${fid}`, {
        jar: ctx.jar,
        headers: { Referer: `${HOST}/?v=${fid}` },
        timeoutMs: 15000,
    });
    let embedUrl = embedReq.url || `${HOST}/embed/${fid}`;
    let html = await embedReq.text();
    const form = bitpornoFormRequest(html, embedUrl);
    if (form) {
        const target = new URL(form.url);
        const isPost = form.method === 'post';
        if (!isPost) for (const [k, v] of form.params) target.searchParams.set(k, v);
        const submitted = await fetchWithTimeout(
            target.toString(),
            compact({
                jar: ctx.jar,
                method: isPost ? 'POST' : 'GET',
                body: isPost ? form.params.toString() : undefined,
                headers: isPost ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {},
                timeoutMs: 15000,
            }),
        );
        embedUrl = submitted.url || embedUrl;
        html = await submitted.text();
    }

    const fileUrl = /file\s*:\s*"((?:https?:\/\/|\/)[^<>"]+)"/.exec(html)?.[1];
    const raw = pickBitpornoSourcesJson(html) ?? pickBitpornoSourceTags(html) ?? fileUrl ?? null;
    if (!raw) return { success: false, error: 'BitpornoCom: no source found (plugin defect)' };
    return compact({
        success: true,
        url: new URL(raw, embedUrl).toString(),
        name: title ? unescapeHtml(title).trim() : undefined,
        referer: embedUrl,
        headers: { Referer: embedUrl },
    });
}
