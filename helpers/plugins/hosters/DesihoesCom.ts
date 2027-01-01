import { createDecipheriv, createHash } from 'node:crypto';
import { extractVideoFromSpecHtml } from '../../engines/jd_video_spec.ts';
import { compact } from '../../lib/compact.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';
import { getPluginSpec } from '../../lib/spec_loader.ts';

export function decryptDesihoesSrc(src: string, vitem: string): string | null {
    const parts = vitem.split('.');
    if (parts.length !== 2) return null;
    const key = createHash('sha256')
        .update(parts[0] ?? '')
        .digest('hex')
        .slice(0, 32);
    const iv = createHash('sha256')
        .update(parts[1] ?? '')
        .digest('hex')
        .slice(0, 16);
    try {
        const cipherText = Buffer.from(Buffer.from(src, 'base64').toString('latin1'), 'base64');
        const decipher = createDecipheriv('aes-256-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
        const plain = Buffer.concat([decipher.update(cipherText), decipher.final()]).toString('utf8');
        return /^https?:\/\/.+$/i.test(plain) ? plain : null;
    } catch {
        return null;
    }
}

export function findDesihoesEncryptedUrl(html: string): string | null {
    const vitem = /var\s+vitem\s*=\s*"([^"]+)"/.exec(html)?.[1];
    const blob = /let\s+vid_files\s*=\s*'(.*?)';/.exec(html)?.[1];
    if (!vitem || !blob) return null;
    const json = blob
        .replace(/'\s*\+\s*'/g, '')
        .replace(/,\s*]/g, ']')
        .replace(/,\s*}/g, '}');
    let files: unknown;
    try {
        files = schema.read(
            schema.parse(json),
            schema.object({ vid_files: schema.optional(schema.unknown) }),
        ).vid_files;
    } catch {
        return null;
    }
    if (!Array.isArray(files)) return null;
    let bestSrc: string | null = null;
    let bestRes = -1;
    for (const entry of schema.read(
        files,
        schema.array(schema.object({ res: schema.optional(schema.unknown), src: schema.optional(schema.unknown) })),
    )) {
        const res = Number.parseInt(String(entry?.res), 10);
        if (!Number.isNaN(res) && res > bestRes && entry.src !== undefined) {
            bestRes = res;
            bestSrc = String(entry.src);
        }
    }
    return bestSrc ? decryptDesihoesSrc(bestSrc, vitem) : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (resp.status === 404 || resp.status === 500) return { success: false, error: 'DesihoesCom: video not found' };
    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    if (/>\s*This is a private video/.test(html)) {
        return { success: false, error: 'DesihoesCom: private video (account required)', auth_required: true };
    }
    const encrypted = findDesihoesEncryptedUrl(html);
    if (encrypted) return { success: true, url: encrypted, referer: pageUrl, headers: { Referer: pageUrl } };
    const extracted = extractVideoFromSpecHtml(html, pageUrl, getPluginSpec('hoster', ctx.entry.id));
    if (!extracted) return { success: false, error: 'DesihoesCom: no playable stream found' };
    return compact({
        success: true,
        url: extracted.url,
        name: extracted.title,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    });
}
