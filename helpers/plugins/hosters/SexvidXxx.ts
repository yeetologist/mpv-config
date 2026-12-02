/**
 * SexvidXxx resolver (sexvid.xxx, pornid.xxx). Port of JDownloader's hoster/SexvidXxx.java: every browser instance
 * carries redirect_to_lang=www.<host>, then the standard KernelVideoSharingComV2 flow runs (engines/kvs.ts).
 * JD-SYNC hoster/SexvidXxx.java:32-36
 */
import { resolve as kvsResolve } from '../../engines/kvs.ts';
import type { CookieJar } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function applySexvidLanguageCookie(jar: CookieJar, mainDomain: string): void {
    jar.set('redirect_to_lang', `www.${mainDomain}`);
}

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    applySexvidLanguageCookie(ctx.jar, ctx.entry.mainDomain ?? 'sexvid.xxx');
    return kvsResolve(ctx);
}
