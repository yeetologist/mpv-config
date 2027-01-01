import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import * as schema from '../../lib/schema.ts';

const API_BASE = 'https://api.flyfile.app/api';

export function extractFlyfileFid(url: string): string | null {
    return /\/v\/([a-zA-Z0-9]{10,})\/?/.exec(url)?.[1] ?? null;
}

export function parseFlyfilePublic(json: string): {
    token: string;
    status: string;
    name?: string;
    disableDownload: boolean;
} | null {
    try {
        const parsed = schema.read(
            schema.parse(json),
            schema.object({
                token: schema.optional(schema.unknown),
                status: schema.optional(schema.unknown),
                name: schema.optional(schema.unknown),
                videoSettings: schema.optional(schema.object({ disableDownload: schema.optional(schema.unknown) })),
            }),
        );
        if (typeof parsed.token !== 'string' || typeof parsed.status !== 'string') return null;
        return compact({
            token: parsed.token,
            status: parsed.status,
            name: typeof parsed.name === 'string' ? parsed.name : undefined,
            disableDownload: parsed.videoSettings?.disableDownload === true,
        });
    } catch {
        return null;
    }
}

export function parseFlyfileAssign(json: string): { url: string; token: string } | null {
    try {
        const parsed = schema.read(
            schema.parse(json),
            schema.object({ url: schema.optional(schema.unknown), token: schema.optional(schema.unknown) }),
        );
        if (typeof parsed.url !== 'string' || typeof parsed.token !== 'string') return null;
        return { url: parsed.url, token: parsed.token };
    } catch {
        return null;
    }
}

export function buildFlyfileHls(assign: { url: string; token: string }): string {
    return `${assign.url.replace(/\/$/, '')}/hls/${assign.token}/master.m3u8`;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractFlyfileFid(ctx.url);
    if (!fid) return { success: false, error: 'FlyfileApp: file id not found in URL' };

    const headers: Record<string, string> = { 'User-Agent': DEFAULT_USER_AGENT };
    const info = await fetchWithTimeout(`${API_BASE}/public/file/${encodeURIComponent(fid)}`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (info.status === 404) {
        return { success: false, error: 'FlyfileApp: invalid or expired link (HTTP 404)' };
    }
    if (!info.ok) {
        return { success: false, error: `FlyfileApp: HTTP ${info.status}` };
    }
    const meta = parseFlyfilePublic(await info.text());
    if (!meta) return { success: false, error: 'FlyfileApp: malformed public file response' };
    if (meta.status.toUpperCase() !== 'READY') {
        return { success: false, error: `FlyfileApp: unexpected file status: ${meta.status}` };
    }
    if (!meta.disableDownload) {
        return {
            success: false,
            error: 'FlyfileApp: download needs Cloudflare Turnstile captcha and streaming is disabled for this file',
        };
    }

    const assignResp = await fetchWithTimeout(`${API_BASE}/streaming/assign/${encodeURIComponent(meta.token)}`, {
        jar: ctx.jar,
        headers: { ...headers, Accept: 'application/json' },
        timeoutMs: 15000,
    });
    if (!assignResp.ok) {
        return { success: false, error: `FlyfileApp: streaming assign HTTP ${assignResp.status}` };
    }
    const assign = parseFlyfileAssign(await assignResp.text());
    if (!assign) return { success: false, error: 'FlyfileApp: malformed streaming assign response' };

    return compact({
        success: true,
        url: buildFlyfileHls(assign),
        name: meta.name,
        referer: ctx.url,
        headers: { Referer: ctx.url },
    });
}
