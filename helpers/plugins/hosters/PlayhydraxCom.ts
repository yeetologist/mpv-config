/**
 * PlayhydraxCom resolver (playhydrax.com, abyss.to, abysscdn.com).
 * Port of JDownloader's hoster/PlayhydraxCom.java:
 * 1. Extracts `const datas = "<base64>"` JSON & decrypts `media` via AES-128-CTR (key = md5("user_id:slug:md5_id"))
 * 2. Falls back to Playwright media sniffer if CDN layout changed
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import { sniffMediaUrl } from '../../lib/playwright.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

function aesCtrDecrypt(encrypted: Buffer, keyHex: string): Buffer {
    const key = Buffer.from(keyHex, 'utf8').subarray(0, 32);
    const iv = Buffer.alloc(16, 0);
    const decipher = createDecipheriv(key.length === 32 ? 'aes-256-ctr' : 'aes-128-ctr', key, iv);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT, Referer: ctx.url };
    const resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (resp.status === 404) {
        return { success: false, error: 'PlayhydraxCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `PlayhydraxCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const title = extractPageTitle(html);

    const datasM = /const\s+datas\s*=\s*"([^"]+)"/.exec(html);
    if (datasM) {
        try {
            const rawJson = Buffer.from(datasM[1], 'base64').toString('latin1');
            const datas = JSON.parse(rawJson) as {
                user_id?: number;
                slug?: string;
                md5_id?: number | string;
                media?: string;
            };
            if (datas.media && datas.md5_id !== undefined && datas.user_id !== undefined && datas.slug) {
                const seed = `${datas.user_id}:${datas.slug}:${datas.md5_id}`;
                const keyHex = createHash('md5').update(seed, 'utf8').digest('hex');
                const plain = aesCtrDecrypt(Buffer.from(datas.media, 'latin1'), keyHex).toString('utf8');
                const media = JSON.parse(plain) as {
                    mp4?: {
                        sources?: Array<{ status?: boolean; size?: number; res_id?: number; sub?: string }>;
                        domains?: string[];
                    };
                };
                const sources = (media.mp4?.sources ?? []).filter((s) => s.status);
                const domains = media.mp4?.domains ?? [];
                if (sources.length > 0 && domains.length > 0) {
                    const best = sources.sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
                    const domain =
                        domains.find((d) => best.sub && d.includes(best.sub)) ??
                        domains[(best.size ?? 0) % domains.length];
                    const url = `https://${domain}/${datas.md5_id}/${best.res_id ?? 0}`;
                    return { success: true, url, name: title, referer: pageUrl, headers: { Referer: pageUrl } };
                }
            }
        } catch {
            // Fall through to generic/Playwright
        }
    }

    const cands = extractMediaCandidates(html, pageUrl);
    if (cands.length > 0) {
        return { success: true, url: cands[0].url, name: title, referer: pageUrl };
    }

    const sniffed = await sniffMediaUrl(pageUrl, { timeoutMs: 12000, referer: pageUrl });
    if (sniffed.url) {
        return { success: true, url: sniffed.url, name: title || sniffed.title, referer: pageUrl };
    }
    return { success: false, error: 'PlayhydraxCom: no playable sources found' };
}
