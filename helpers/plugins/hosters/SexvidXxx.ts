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
