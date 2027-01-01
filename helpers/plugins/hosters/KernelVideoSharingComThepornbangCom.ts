import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { playResult } from '../kvs_shared.ts';

const OK_QUALITY_HEIGHT: [string, number][] = [
    ['url_quadhd', 2160],
    ['url_fullhd', 1080],
    ['url_high', 720],
    ['url_medium', 480],
    ['url_low', 360],
    ['url_tiny', 240],
    ['url_mobile', 144],
];

export function decryptOkRuSessionKey(encrypted: string, password: string): string {
    const box = schema.read(
        schema.parse(Buffer.from(encrypted, 'base64').toString('utf8')),
        schema.object({ salt: schema.text, iv: schema.text, ciphertext: schema.text, iterations: schema.number }),
    );
    const key = pbkdf2Sync(password, Buffer.from(box.salt, 'hex'), box.iterations, 32, 'sha512');
    const decipher = createDecipheriv('aes-256-cbc', key, Buffer.from(box.iv, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(box.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

export function parseOkRuMp4Urls(xml: string): { height: number; url: string }[] {
    const out: { height: number; url: string }[] = [];
    for (const [tag, height] of OK_QUALITY_HEIGHT) {
        const url = new RegExp(`<${tag}>(https?://[^<]+)`).exec(xml)?.[1];
        if (url) out.push({ height, url: unescapeHtml(url) });
    }
    return out.sort((a, b) => b.height - a.height);
}

async function okRuMp4Url(html: string): Promise<string | undefined> {
    const args = /generate_mp4\('([^)]+)/.exec(html)?.[1];
    if (!args) return undefined;
    const [enc = '', pwd = '', vid = ''] = args.replace(/'/g, '').split(', ');
    try {
        const query = new URLSearchParams({
            application_key: 'CBAFJIICABABABABA',
            fields: 'video.url_tiny,video.url_low,video.url_high,video.url_medium,video.url_quadhd,video.url_mobile,video.url_ultrahd,video.url_fullhd,',
            method: 'video.get',
            session_key: decryptOkRuSessionKey(enc, pwd),
            vids: vid,
        });
        const resp = await fetchWithTimeout(`https://api.ok.ru/fb.do?${query}`, {
            headers: { 'User-Agent': DEFAULT_USER_AGENT },
            timeoutMs: 15000,
        });
        return parseOkRuMp4Urls(await resp.text())[0]?.url;
    } catch {
        return undefined;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const pageUrl = resp.url || ctx.url;
    const okUrl = resp.ok ? await okRuMp4Url(await resp.text()) : undefined;
    return okUrl ? playResult(ctx, okUrl, pageUrl) : kvsResolve(ctx);
}
