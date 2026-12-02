/**
 * PeestreamCom resolver (peestream.com, peeplayer.com).
 * Port of JDownloader's hoster/PeestreamCom.java:149-168: read MSG_ID / STOK / STRIM_BASE
 * from the embed page and build <base>/m/<msgID>/master.m3u8?t=<token> (HLS master).
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export interface PeestreamPlayer {
    msgId: string;
    token: string;
    streamBase?: string;
}

export function extractPeestreamFid(url: string): string | null {
    return /\/(?:v|e)\/([A-Za-z0-9]+)/.exec(url)?.[1] ?? null;
}

export function parsePeestreamPlayer(html: string): PeestreamPlayer | null {
    const msgId = /var MSG_ID\s*=\s*(\d+)/.exec(html)?.[1];
    const token = /var STOK\s*=\s*"([^"]+)"/.exec(html)?.[1];
    if (!msgId || !token) return null;
    const streamBase = /var STRIM_BASE\s*=\s*"(https?:\/\/[^"]+)"/.exec(html)?.[1];
    return { msgId, token, streamBase };
}

export function buildPeestreamMasterUrl(streamBase: string, msgId: string, token: string): string {
    return `${streamBase.replace(/\/+$/, '')}/m/${msgId}/master.m3u8?t=${encodeURIComponent(token)}`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractPeestreamFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'PeestreamCom: video id not found in URL' };
    }

    const embedUrl = `https://${new URL(ctx.url).hostname}/e/${fid}`;
    const resp = await fetchWithTimeout(embedUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'PeestreamCom: video not found (HTTP 404)' };
    }
    if (!resp.ok) {
        return { success: false, error: `PeestreamCom: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || embedUrl;
    const html = await resp.text();
    if (!/var MSG_ID\s*=/.test(html)) {
        return { success: false, error: 'PeestreamCom: video offline or removed' };
    }

    const player = parsePeestreamPlayer(html);
    if (!player) {
        return { success: false, error: 'PeestreamCom: failed to find stream token' };
    }

    const streamBase = player.streamBase || new URL(pageUrl).origin;
    return {
        success: true,
        url: buildPeestreamMasterUrl(streamBase, player.msgId, player.token),
        name: /var INFO_TITLE\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(html)?.[1] ?? undefined,
        referer: pageUrl,
        headers: { Referer: pageUrl },
    };
}
