import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { unescapeHtml } from '../../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

const EMBED_RE = /^https?:\/\/(?:www\.)?media\.xxxaporn\.com\/video\/(\d+)/i;

export function extractXxxAPornEmbedSrc(xml: string): string | null {
    const m = /<src>(http:\/\/[^<>"]*?)<\/src>/i.exec(xml);
    return m ? unescapeHtml(required(m[1])) : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const url = ctx.url.replace('xxxaporndecrypted.com/', 'xxxaporn.com/');
    const embed = EMBED_RE.exec(url);
    if (!embed) return resolveVideoSpec({ ...ctx, url });
    const configUrl = `http://media.xxxaporn.com/media/player/config_embed.php?vkey=${embed[1]}`;
    const resp = await fetchWithTimeout(configUrl, {
        jar: ctx.jar,
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    const xml = await resp.text();
    if (/Invalid video key!/i.test(xml)) return { success: false, error: 'XXXAPornCom: video not found' };
    const src = extractXxxAPornEmbedSrc(xml);
    if (!src) return { success: false, error: 'XXXAPornCom: no playable stream found' };
    return { success: true, url: src, referer: configUrl, headers: { Referer: configUrl } };
}
