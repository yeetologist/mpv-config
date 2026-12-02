/**
 * BiguzNet resolver. Port of JDownloader's hoster/BiguzNet.java anti-bot step (BiguzNet.java:103-113): when the page
 * carries an `escape("<hex>")` challenge, JD sets the ct_headless and verify cookies and reloads. The source regex is
 * in spec_overrides/adult_video.json.
 */
// JD-SYNC: hoster/BiguzNet.java:97-125
import { resolve as resolveVideoSpec } from '../../engines/jd_video_spec.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

/** Sets the anti-bot cookies JD sets for a challenge page. Returns false when the page has no challenge. */
export function setBiguzAntiBotCookies(html: string, jar: PluginContext['jar']): boolean {
    const hash = /escape\("([a-f0-9]+)/.exec(html)?.[1];
    if (!hash) return false;
    jar.set('ct_headless', encodeURIComponent(btoa(`${hash}:false`)));
    jar.set('verify', hash);
    return true;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    // Probe once for the challenge; the engine fetch below runs with the cookies already in the jar.
    const probe = await fetchWithTimeout(ctx.url, { jar: ctx.jar, timeoutMs: 15000 });
    if (probe.ok) setBiguzAntiBotCookies(await probe.text(), ctx.jar);
    return resolveVideoSpec(ctx);
}
