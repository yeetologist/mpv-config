import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function setBiguzAntiBotCookies(html: string, jar: PluginContext['jar']): boolean {
    const hash = /escape\("([a-f0-9]+)/.exec(html)?.[1];
    if (!hash) return false;
    jar.set('ct_headless', encodeURIComponent(btoa(`${hash}:false`)));
    jar.set('verify', hash);
    return true;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const probe = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (probe.ok) setBiguzAntiBotCookies(await probe.text(), ctx.jar);
    return resolveVideoSpec(ctx);
}
