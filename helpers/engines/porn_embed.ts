import { loadCatalog, normalizeHost } from '../lib/chain.ts';
import { compact } from '../lib/compact.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult, PluginContext, PluginSpec } from '../lib/plugin_types.ts';
import { required } from '../lib/required.ts';
import { getPluginSpec, matchesOfflineSpec } from '../lib/spec_loader.ts';
import { extractEmbedIframes, extractMediaCandidates, extractPageTitle, looksOffline } from './generic_media.ts';
import { parseKvsHtml } from './kvs.ts';

export interface PornEmbedOptions {
    allow?: (absUrl: string) => boolean;
}

const SKIP_EMBED_HOSTS =
    /(?:google|googletagmanager|googlesyndication|doubleclick|facebook|twitter|x\.com|instagram|tiktok|reddit|pinterest|disqus|cloudflare|recaptcha|hcaptcha|exoclick|juicyads|trafficjunky|tsyndicate|chaturbate|stripchat|bongacams|livejasmin)/i;

function safeDecode(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

export function parsePornEmbedHtml(
    html: string,
    pageUrl: string,
    selfHost: string,
    spec: PluginSpec = {},
    opts: PornEmbedOptions = {},
): { title?: string; items: CrawlItem[] } {
    const title = extractPageTitle(html);
    const items: CrawlItem[] = [];
    const seen = new Set<string>();

    const add = (rawUrl: string, label?: string) => {
        try {
            const abs = new URL(unescapeHtml(rawUrl).trim(), pageUrl).toString();
            if (!/^https?:\/\//i.test(abs)) return;
            const u = new URL(abs);
            const h = u.hostname.toLowerCase().replace(/^www\./, '');
            if (SKIP_EMBED_HOSTS.test(h)) return;
            if (opts.allow && !opts.allow(abs)) return;
            if (seen.has(abs)) return;
            seen.add(abs);
            items.push(compact({ url: abs, name: label || title, referer: pageUrl }));
        } catch {}
    };

    for (const iframeUrl of extractEmbedIframes(html, pageUrl)) {
        try {
            const ih = new URL(iframeUrl).hostname.toLowerCase().replace(/^www\./, '');
            if (ih === selfHost && !/embed|player/i.test(iframeUrl)) continue;
            add(iframeUrl);
        } catch {}
    }

    for (const m of html.matchAll(/data-(?:embed|video|src|url|player)=["']((?:https?:)?\/\/[^"']+)["']/gi)) {
        add(required(m[1]));
    }

    if (items.length === 0) {
        for (const pat of spec.regexes ?? []) {
            try {
                for (const m of html.matchAll(new RegExp(pat, 'gi'))) add(safeDecode(m[1] ?? m[0]));
            } catch {}
        }
    }

    if (items.length === 0) {
        for (const cand of extractMediaCandidates(html, pageUrl)) {
            add(cand.url, title);
        }
    }
    if (items.length === 0) {
        const kvs = parseKvsHtml(html, pageUrl);
        if (kvs) add(kvs.url, title);
    }

    return compact({ title, items });
}

export function selfHostedHosterId(pageUrl: string): string | undefined {
    const host = normalizeHost(pageUrl);
    const id = host ? loadCatalog().domainToHoster[host] : undefined;
    return id && loadCatalog().hosters[id]?.implemented ? id : undefined;
}

export async function crawl(
    ctx: PluginContext,
    extraHeaders: Record<string, string> = {},
    opts: PornEmbedOptions = {},
): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(ctx.url, {
        jar: ctx.jar,
        headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            ...extraHeaders,
        },
        timeoutMs: 15000,
    });
    if (resp.status === 404) {
        return { success: false, error: `${ctx.entry.id}: page not found (HTTP 404)` };
    }
    if (!resp.ok) {
        return { success: false, error: `${ctx.entry.id}: HTTP ${resp.status} ${resp.statusText}` };
    }

    const pageUrl = resp.url || ctx.url;
    const html = await resp.text();
    const spec = getPluginSpec('decrypter', ctx.entry.id);
    if (matchesOfflineSpec(html, spec.offlineRegexes)) {
        return { success: false, error: `${ctx.entry.id}: video offline or removed` };
    }
    const { title, items } = parsePornEmbedHtml(html, pageUrl, ctx.host, spec, opts);

    if (items.length === 0) {
        if (looksOffline(html)) {
            return { success: false, error: `${ctx.entry.id}: video offline or removed` };
        }
        if (selfHostedHosterId(pageUrl))
            return compact({ success: true, title, items: [compact({ url: pageUrl, name: title })] });
        return { success: false, error: `${ctx.entry.id}: no embedded videos found` };
    }

    return compact({ success: true, title, items });
}
