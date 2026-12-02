/**
 * LixstreamCom resolver (66 domains: lixstream, videy, poopmv, doodmv, teramv, twimg, etc.).
 * Port of JDownloader's hoster/LixstreamCom.java:
 * 1. POST https://api.lixstreamingcaio.com/v2/s/home/resources/<short_id> (or GET /resource/<suid>/<sid>)
 * 2. GET /v2/s/assets/f?id=<internal_id>&uid=<uid>
 * 3. AES-256-CBC decrypt base64 `url` with JD's static key/IV -> direct .mp4 / .m3u8 URL
 */
import { createDecipheriv } from 'node:crypto';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const API_BASE = 'https://api.lixstreamingcaio.com/v2';
const AES_KEY = Buffer.from('GNgN1lHXIFCQd8hSEZIeqozKInQTFNXj', 'utf8');
const AES_IV = Buffer.from('2Xk4dLo38c9Z2Q2a', 'utf8');

export function decryptLixstreamUrl(encryptedBase64: string): string {
    const buf = Buffer.from(encryptedBase64, 'base64');
    const decipher = createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
    const plain = Buffer.concat([decipher.update(buf), decipher.final()]);
    return plain.toString('utf8').trim();
}

export function extractLixstreamIds(rawUrl: string): { shortId?: string; suid?: string; sid?: string } {
    /* JD: /(?:e|s)/([a-zA-Z0-9]{8,})(\?p=(\d+)&f=([a-f0-9-]{32,}))? -> group 2 = suid, group 3 = sid */
    try {
        const u = new URL(rawUrl);
        const p = u.searchParams.get('p');
        const f = u.searchParams.get('f');
        if (p && f) return { suid: p, sid: f };
    } catch {
        // not an absolute URL, fall through to path parsing
    }
    const folderM = /\/(?:s|e|d|v)\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)/.exec(rawUrl);
    if (folderM) return { suid: folderM[1], sid: folderM[2] };
    const singleM = /\/(?:s|e|d|v|f)\/([A-Za-z0-9_-]+)/.exec(rawUrl);
    if (singleM) return { shortId: singleM[1] };
    return {};
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const ids = extractLixstreamIds(ctx.url);
    if (!ids.shortId && !(ids.suid && ids.sid)) {
        return { success: false, error: `LixstreamCom: unsupported URL ${ctx.url}` };
    }

    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Referer: ctx.url,
    };

    const metaUrl =
        ids.suid && ids.sid
            ? `${API_BASE}/s/home/resource/${ids.suid}/${ids.sid}`
            : `${API_BASE}/s/home/resources/${ids.shortId}`;
    const metaResp = await fetchWithTimeout(metaUrl, {
        method: ids.suid && ids.sid ? 'GET' : 'POST',
        jar: ctx.jar,
        headers: ids.suid && ids.sid ? headers : { ...headers, 'Content-Type': 'application/json' },
        body: ids.suid && ids.sid ? undefined : '',
        timeoutMs: 15000,
    });

    if (metaResp.status === 404) {
        return { success: false, error: 'LixstreamCom: video not found (HTTP 404)' };
    }
    if (!metaResp.ok) {
        return { success: false, error: `LixstreamCom: API HTTP ${metaResp.status}` };
    }

    const meta = (await metaResp.json()) as {
        suid?: string;
        files?: Array<{ id?: string; display_name?: string; thumbnail?: string }>;
    };
    const fileinfo = meta.files?.[0];
    if (!fileinfo?.id) {
        return { success: false, error: 'LixstreamCom: file not found in API response' };
    }

    let uid = meta.suid || ids.suid || '';
    if (!uid && fileinfo.thumbnail) {
        uid = /xbox-streaming\/(\d+)/i.exec(fileinfo.thumbnail)?.[1] ?? '';
    }
    if (!uid) {
        return { success: false, error: 'LixstreamCom: unable to determine uid' };
    }

    const assetResp = await fetchWithTimeout(
        `${API_BASE}/s/assets/f?id=${encodeURIComponent(fileinfo.id)}&uid=${encodeURIComponent(uid)}`,
        { jar: ctx.jar, headers, timeoutMs: 15000 },
    );
    if (!assetResp.ok) {
        return { success: false, error: `LixstreamCom: assets API HTTP ${assetResp.status}` };
    }

    const asset = (await assetResp.json()) as { url?: string };
    if (!asset.url) {
        return { success: false, error: 'LixstreamCom: encrypted stream URL missing' };
    }

    const dllink = decryptLixstreamUrl(asset.url);
    const name = (fileinfo.display_name || fileinfo.id).replace(/\.m3u8$/i, '');

    return {
        success: true,
        url: dllink,
        name,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    };
}
