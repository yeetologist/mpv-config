import { getPluginAuth } from '../lib/cookies.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { HosterResult, PluginContext } from '../lib/plugin_types.ts';
import * as schema from '../lib/schema.ts';

export function extractK2sFileId(rawUrl: string): string | null {
    const m = /\/(?:file|preview|embed)\/([a-z0-9]{10,20})/i.exec(rawUrl);
    return m?.[1] ?? null;
}

function apiBaseForHost(host: string): string {
    if (host.includes('fboom') || host.includes('fileboom')) return 'https://fboom.me/api/v2';
    if (host.includes('tezfiles')) return 'https://tezfiles.com/api/v2';
    return 'https://k2s.cc/api/v2';
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fileId = extractK2sFileId(ctx.url);
    if (!fileId) {
        return { success: false, error: `${ctx.entry.id}: invalid K2S file URL` };
    }

    const base = apiBaseForHost(ctx.host);
    const auth = getPluginAuth(ctx.entry.id);
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        'Content-Type': 'application/json',
    };

    const payload: { file_id: string; access_token?: string } = { file_id: fileId };
    if (auth.token) payload.access_token = auth.token;

    const resp = await fetchWithTimeout(`${base}/getUrl`, {
        method: 'POST',
        jar: ctx.jar,
        headers,
        body: JSON.stringify(payload),
        timeoutMs: 15000,
    });

    const text = await resp.text();
    let json: { status?: string; url?: string; message?: string; errorCode?: number; captcha_url?: string };
    try {
        json = schema.read(
            schema.parse(text),
            schema.object({
                status: schema.optional(schema.text),
                url: schema.optional(schema.text),
                message: schema.optional(schema.text),
                errorCode: schema.optional(schema.number),
                captcha_url: schema.optional(schema.text),
            }),
        );
    } catch {
        return { success: false, error: `${ctx.entry.id}: invalid JSON from K2S API` };
    }

    if (json.status === 'success' && json.url) {
        return { success: true, url: json.url, referer: ctx.url };
    }
    if (json.captcha_url || /captcha/i.test(json.message || '')) {
        return {
            success: false,
            error: `${ctx.entry.id}: K2S free download requires captcha (use AllDebrid or access token)`,
            captcha_required: true,
        };
    }
    if (/premium|only\s+for\s+premium/i.test(json.message || '')) {
        return {
            success: false,
            error: `${ctx.entry.id}: premium account required`,
            auth_required: true,
        };
    }
    return { success: false, error: `${ctx.entry.id}: ${json.message || 'K2S API denied download'}` };
}
