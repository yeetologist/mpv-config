import { compact } from '../lib/compact.ts';
import { unescapeHtml } from '../lib/html.ts';
import { type CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';
import type { CrawlItem, DecrypterResult } from '../lib/plugin_types.ts';
import { required } from '../lib/required.ts';

export interface SexPage {
    status: number;
    url: string;
    html: string;
}

export const MAX_USER_PAGES = 50;

const BROWSER_HEADERS = {
    'User-Agent': DEFAULT_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};
const IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const USER_PATH = /^\/user\/[a-z0-9-]+\/[a-z0-9-]+\//i;
const SEX_COM_PATH =
    /^\/(?:video\/\d+|user\/[a-z0-9-]+\/[a-z0-9-]+\/|pin\/\d+(?:-[a-z0-9-]+)?\/|picture\/\d+\/?|link\/out\?id=\d+)/i;
const SEX_CRAWLER_PATH =
    /^\/(?:(?:[a-z]{2}\/)?shorts\/(?:creator\/)?[\w-]+\/video\/[\w-]+|user\/[a-z0-9-]+\/[a-z0-9-]+\/|pin\/\d+(?:-[a-z0-9-]+)?\/|[a-z]{2}\/pics\/\d+|(?:[a-z]{2}\/)?gifs\/\d+\/?|picture\/\d+\/?|link\/out\?id=\d+)/i;

function sexUrlMatches(url: string, path: RegExp): boolean {
    try {
        const u = new URL(url);
        return /(^|\.)sex\.com$/i.test(u.hostname) && path.test(u.pathname + u.search);
    } catch {
        return false;
    }
}

export function sexComCanHandle(url: string): boolean {
    return sexUrlMatches(url, SEX_COM_PATH);
}

export function sexCrawlerCanHandle(url: string): boolean {
    return sexUrlMatches(url, SEX_CRAWLER_PATH);
}

export function isSexUserUrl(url: string): boolean {
    try {
        return USER_PATH.test(new URL(url).pathname);
    } catch {
        return false;
    }
}

export function toHttps(url: string): string {
    return url.replace(/^http:\/\//i, 'https://');
}

export async function getSexPage(url: string, jar: CookieJar): Promise<SexPage> {
    const resp = await fetchWithTimeout(url, { jar, headers: BROWSER_HEADERS, timeoutMs: 15000 });
    return { status: resp.status, url: resp.url || url, html: await resp.text() };
}

export async function sexLinkOut(url: string, jar: CookieJar): Promise<DecrypterResult> {
    const resp = await fetchWithTimeout(url, { jar, headers: BROWSER_HEADERS, redirect: 'manual', timeoutMs: 15000 });
    const location = resp.headers.get('location');
    if (!location) return { success: false, error: 'sex.com: link/out has no redirect target' };
    return { success: true, items: [{ url: new URL(location, url).toString() }] };
}

export function sexTitle(html: string): string | undefined {
    const name = /(?:Picture|Video|Gif)\s*-\s*<span itemprop\s*=\s*"name"\s*>\s*(.*?)\s*<\/span>/.exec(html)?.[1];
    const raw = name ?? /<title>\s*([^<>"]*?)\s*<\/title>/i.exec(html)?.[1];
    const title = unescapeHtml(raw ?? '')
        .replace(/#/g, '')
        .replace(/ \| Sex\.com/i, '')
        .trim();
    return title.length > 2 ? title : undefined;
}

export function sexImageOrExternal(page: SexPage): CrawlItem[] {
    const external = /<div class="from">From <a rel="nofollow" href="(https?:\/\/[^<>"]*?)"/.exec(page.html)?.[1];
    if (external) return [{ url: unescapeHtml(external), referer: page.url }];
    const image =
        /<link rel="image_src" href="(http[^<>"]*?)"/.exec(page.html)?.[1] ??
        /="pin-carousel-image" src="(https?:\/\/[^"]+)/.exec(page.html)?.[1] ??
        /<link rel="preload" as="image" href="(http[^<>"]*?\.gif)"/.exec(page.html)?.[1] ??
        /<div class="image_frame"[^<>]*>\s*(?:<[^<>]*>)?\s*<img alt=[^<>]*?src="(https?:\/\/[^<>"]*?)"/.exec(
            page.html,
        )?.[1];
    if (!image) return [];
    const url = unescapeHtml(image);
    const ext = /\.(gif|jpe?g|png|webp)(?:[?#]|$)/i.exec(url)?.[0]?.toLowerCase() ?? '.webp';
    const title = sexTitle(page.html);
    return [
        compact({
            url,
            name: title ? `${title}${ext}` : undefined,
            referer: page.url,
            headers: { Accept: IMAGE_ACCEPT },
        }),
    ];
}

function pageLinks(html: string, base: string): string[] {
    const out: string[] = [];
    for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)/gi)) {
        try {
            out.push(new URL(unescapeHtml(required(m[1])), base).toString());
        } catch {}
    }
    return out;
}

export async function sexUserItems(
    first: SexPage,
    canHandle: (url: string) => boolean,
    jar: CookieJar,
): Promise<CrawlItem[]> {
    const items: CrawlItem[] = [];
    const seen = new Set<string>();
    let page = first;
    for (let n = 1; ; n++) {
        let added = 0;
        for (const url of pageLinks(page.html, page.url)) {
            if (!canHandle(url) || isSexUserUrl(url) || seen.has(url)) continue;
            seen.add(url);
            items.push({ url });
            added++;
        }
        const next = /rel\s*=\s*"next"\s*href\s*=\s*"(https?:\/\/[^"]*page=\d+)"/.exec(page.html)?.[1];
        if (added === 0 || !next || n >= MAX_USER_PAGES) break;
        page = await getSexPage(next, jar);
    }
    return items;
}
