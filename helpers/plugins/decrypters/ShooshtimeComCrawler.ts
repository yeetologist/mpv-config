import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { DecrypterResult, PluginContext } from '../../lib/plugin_types.ts';

const SELF_VIDEO_RE = /^https?:\/\/(?:www\.)?shooshtime\.com\/videos\/\d+\/[a-z0-9\-_]+\/?$/i;

export function canonicalShooshtimeUrl(rawUrl: string): string {
    return rawUrl.replace(/_/g, '-');
}

export function isSelfHostedShooshtimeUrl(rawUrl: string): boolean {
    return SELF_VIDEO_RE.test(rawUrl);
}

export async function crawl(ctx: PluginContext): Promise<DecrypterResult> {
    const parameter = ctx.url.replace(/^http:/i, 'https:');
    const resp = await fetchWithTimeout(parameter, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        redirect: 'manual',
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: 'ShooshtimeComCrawler: video not found (HTTP 404)' };
    }

    const redirect = resp.headers.get('location');
    if (redirect) {
        let target: string;
        try {
            target = new URL(redirect, parameter).toString();
        } catch {
            return { success: false, error: 'ShooshtimeComCrawler: invalid redirect target' };
        }
        if (!isSelfHostedShooshtimeUrl(target)) {
            return { success: true, title: ctx.entry.id, items: [{ url: target, referer: parameter }] };
        }
    }
    return {
        success: true,
        title: ctx.entry.id,
        items: [{ url: canonicalShooshtimeUrl(parameter), referer: parameter }],
    };
}
