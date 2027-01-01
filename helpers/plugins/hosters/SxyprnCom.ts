import { compact } from '../../lib/compact.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const VIDEO_ACCEPT = 'video/webm,video/ogg,video/*;q=0.9,application/ogg;q=0.7,audio/*;q=0.6,*/*;q=0.5';

export function sxyprnToken(ss: number, es: number): string {
    return Buffer.from(`${ss}-sxyprn.com-${es}`, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=/g, '.');
}

export function sxyprnDigitSum(value: string): number {
    let sum = 0;
    for (const ch of value.replace(/[^0-9]/g, '')) sum += Number(ch);
    return sum;
}

export function sxyprnPath(vnfo: string, counter: number): string {
    const tmp = vnfo.split('/');
    const ss = sxyprnDigitSum(tmp[6] ?? '');
    const es = sxyprnDigitSum(tmp[7] ?? '');
    tmp[1] = `${tmp[1]}${counter}/${sxyprnToken(ss, es)}`;
    tmp[5] = String(Number(tmp[5]) - (ss + es));
    return `/${tmp.join('/')}`;
}

export function sxyprnCounter(js: string): number {
    const n = /tmp\[1\]\s*\+\s*=\s*"(\d+)"\s*\+\s*"\/"/.exec(js)?.[1];
    return n ? Number(n) : 8;
}

export function sxyprnTitle(html: string): string | undefined {
    const raw = /<meta property='og:title' content='(.*?)'\/>/.exec(html)?.[1];
    if (raw === undefined) return undefined;
    const title = unescapeHtml(raw)
        .replace(/https?:\/\/.*?(\s+|$)/g, '')
        .replace(/^(.+#\w+)\s*(.+)$/s, '$1')
        .replace(/WATCH FULL VIDEO[\s\S]*/, '')
        .replace(/\s*on SexyPorn$/i, '')
        .trim();
    return title || undefined;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = /\/post\/([a-fA-F0-9]{13})/.exec(ctx.url)?.[1];
    if (!fid) return { success: false, error: 'SxyprnCom: unrecognised URL' };
    const headers = { 'User-Agent': DEFAULT_USER_AGENT };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (resp.status === 404 || /class='page_message'[^>]*>\s*Post Not Found/i.test(html)) {
        return { success: false, error: 'SxyprnCom: post not found' };
    }
    const vnfo = /data-vnfo='([^']+)'/.exec(html)?.[1];
    if (!vnfo) return { success: false, error: 'SxyprnCom: video info missing' };
    if (vnfo.length <= 10) return { success: false, error: 'SxyprnCom: no video source available' };

    let entries: Record<string, unknown>;
    try {
        entries = schema.read(schema.parse(vnfo), schema.dictionary(schema.unknown));
    } catch {
        return { success: false, error: 'SxyprnCom: unreadable video info' };
    }
    const direct = entries[fid];
    const candidates =
        typeof direct === 'string' ? [direct] : Object.values(entries).filter((v) => typeof v === 'string');

    const js = /src\s*=\s*"(\/js\/main.*?)"/.exec(html)?.[1];
    let counter = 8;
    if (js) {
        const jsResp = await fetchWithTimeout(new URL(js, pageUrl).toString(), {
            jar: ctx.jar,
            headers,
            timeoutMs: 15000,
        });
        counter = sxyprnCounter(await jsResp.text());
    }

    for (const candidate of schema.read(candidates, schema.array(schema.text))) {
        const url = new URL(sxyprnPath(candidate, counter), pageUrl).toString();
        const check = await fetchWithTimeout(url, {
            method: 'HEAD',
            jar: ctx.jar,
            headers: { ...headers, Accept: VIDEO_ACCEPT, Referer: pageUrl },
            timeoutMs: 15000,
        });
        if (check.ok) {
            const title = sxyprnTitle(html);
            return compact({
                success: true,
                url: check.url || url,
                name: title ? `${title}.mp4` : undefined,
                referer: pageUrl,
                headers: { Referer: pageUrl },
            });
        }
    }
    return { success: false, error: 'SxyprnCom: no working video source' };
}
