/**
 * Mydaddy.cc / HQPorner direct MP4 resolver.
 * Mirrors JDownloader's MydaddyCc.java & HqpornerCom.java.
 */
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

async function fetchPage(
    url: string,
    referer?: string,
    origin?: string,
    timeoutMs = 20000,
): Promise<{ status: number; statusText: string; body: string }> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
    };
    if (referer) headers.Referer = referer;
    if (origin) headers.Origin = origin;
    const resp = await fetchWithTimeout(url, { headers, timeoutMs });
    return { status: resp.status, statusText: resp.statusText, body: await resp.text() };
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function resolveMydaddyPage(
    mydaddyUrl: string,
    referer = 'https://hqporner.com/',
    title?: string,
): Promise<ResolverResult> {
    let status: number;
    let body: string;
    try {
        const res = await fetchPage(mydaddyUrl, referer, referer.replace(/\/+$/, ''));
        if (res.status === 404) return { success: false, error: 'Video not found (HTTP 404)' };
        if (res.status >= 400) return { success: false, error: `HTTP Error ${res.status}: ${res.statusText}` };
        status = res.status;
        body = res.body;
    } catch (err) {
        return {
            success: false,
            error: `Failed to fetch embed page: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    if (status === 404 || body.length < 300) {
        return { success: false, error: 'Video not found or empty page' };
    }

    // Domain blocked check (MydaddyCc.java lines 112-120)
    if (/>\s*This domain has been blocked\s*</.test(body)) {
        try {
            const origin = `https://${new URL(referer).host}`;
            const res = await fetchPage(mydaddyUrl, referer, origin);
            body = res.body;
        } catch (err) {
            return {
                success: false,
                error: `Domain blocked recovery failed: ${err instanceof Error ? err.message : String(err)}`,
            };
        }
    }

    // Cat/mouse variable deobfuscation (MydaddyCc.java lines 125-132)
    let serverReal: string | null = null;
    let internalVideoIdReal: string | null = null;
    const catMouse = /"nrpuv"\s*,\s*([a-z0-9]+)\s*\+\s*"pubs\/"\s*\+\s*([a-z0-9]+)/.exec(body);
    if (catMouse) {
        const m1 = new RegExp(`${escapeRegExp(catMouse[1])}="([^"]+)"`).exec(body);
        const m2 = new RegExp(`${escapeRegExp(catMouse[2])}="([^"]+)"`).exec(body);
        if (m1 && m2) {
            serverReal = m1[1];
            internalVideoIdReal = m2[1];
        }
    }

    const qualityMap = new Map<number, string>();
    for (const m of body.matchAll(/<source\b[^>]*?src=["']([^"']*?(\d+)\.mp4)["']/gi)) {
        let u = m[1].replace(/\\\//g, '/');
        if (serverReal && internalVideoIdReal && u.includes('nrpuv')) {
            const newStr = `${serverReal.replace(/\/+$/, '')}/pubs/${internalVideoIdReal.replace(/^\/+|\/+$/g, '')}/`;
            u = u.replace('nrpuv', newStr);
        }
        if (u.startsWith('//')) u = `https:${u}`;
        const q = Number.parseInt(m[2], 10);
        if (!Number.isNaN(q)) qualityMap.set(q, u);
    }

    if (qualityMap.size === 0) {
        for (const m of body.matchAll(/["'](\/\/[^"']+\/(\d+)\.mp4)["']/gi)) {
            const u = `https:${m[1]}`.replace(/\\\//g, '/');
            const q = Number.parseInt(m[2], 10);
            if (!Number.isNaN(q)) qualityMap.set(q, u);
        }
    }

    if (qualityMap.size === 0) {
        return { success: false, error: 'No video stream URLs found in embed page' };
    }

    const qualities = Array.from(qualityMap.keys()).sort((a, b) => a - b);
    const bestQuality = qualities[qualities.length - 1];
    const bestUrl = qualityMap.get(bestQuality)!;

    const posterM = /poster=["'](\/\/[^"']+)["']/.exec(body);
    const posterUrl = posterM ? `https:${posterM[1].replace(/\\\//g, '/')}` : null;

    let finalTitle = title;
    if (!finalTitle) {
        const mFid = /\/video\/([a-z0-9]+)/i.exec(mydaddyUrl);
        finalTitle = mFid ? mFid[1] : 'video';
    }

    return {
        success: true,
        url: bestUrl,
        name: `${finalTitle} [${bestQuality}p]`,
        quality: bestQuality,
        qualities,
        poster: posterUrl,
        referer: mydaddyUrl,
    };
}

export async function resolve(rawUrl: string): Promise<ResolverResult> {
    const url = rawUrl.trim();

    if (/https?:\/\/(?:www\.)?mydaddy\.cc\/video\/[a-z0-9]+/i.test(url)) {
        return resolveMydaddyPage(url, 'https://hqporner.com/');
    }

    if (/https?:\/\/(?:\w+\.)?hqporner(?:pro)?\.com\//i.test(url)) {
        let html: string;
        try {
            const res = await fetchPage(url, 'https://hqporner.com/');
            if (res.status === 404) return { success: false, error: 'HQPorner page not found (HTTP 404)' };
            if (res.status >= 400) return { success: false, error: `HTTP Error ${res.status}: ${res.statusText}` };
            html = res.body;
        } catch (err) {
            return {
                success: false,
                error: `Failed to fetch HQPorner page: ${err instanceof Error ? err.message : String(err)}`,
            };
        }

        let title: string | null = null;
        const h1M = /<h1 class="main-h1"[^>]*>\s*?([^<>"]+)<\/h1>/.exec(html);
        if (h1M) {
            title = h1M[1];
        } else {
            const urlM = /\/hdporn\/\d+-([^/]+)\.html/.exec(url);
            if (urlM) title = urlM[1].replace(/-/g, ' ');
        }
        title = title ? unescapeHtml(title).trim() : 'HQPorner Video';

        const actresses = Array.from(
            new Set(Array.from(html.matchAll(/\/actress\/[^"]+"[^>]+>([^<>"]+)<\/a>/g), (m) => m[1])),
        );
        if (actresses.length > 0) {
            const actressStr = actresses.join(', ');
            if (actressStr && !title.includes(actressStr)) {
                title = `${actressStr} - ${title}`;
            }
        }

        const mydaddyM = /(?:https?:)?\/\/(?:www\.)?mydaddy\.cc\/video\/([a-z0-9]+)/i.exec(html);
        if (mydaddyM) {
            return resolveMydaddyPage(`https://mydaddy.cc/video/${mydaddyM[1]}`, url, title);
        }

        const selfEmbedM = /["'](\/player\/video\.php\?id=[a-f0-9]+)["']/i.exec(html);
        if (selfEmbedM) {
            const playerUrl = new URL(selfEmbedM[1], url).toString();
            try {
                const pRes = await fetchPage(playerUrl, url);
                const directUrls = Array.from(
                    pRes.body.matchAll(/data-fluid-hd[^>]*src='(https?:\/\/[^<>'"\s]+\d+\.mp4)'/gi),
                    (m) => m[1],
                );
                let bestU: string | null = null;
                let maxW = -1;
                for (const u of directUrls) {
                    const wm = /(\d+)\.mp4/.exec(u);
                    const w = wm ? Number.parseInt(wm[1], 10) : 0;
                    if (w > maxW) {
                        maxW = w;
                        bestU = u;
                    }
                }
                if (bestU) {
                    return {
                        success: true,
                        url: bestU,
                        name: maxW > 0 ? `${title} [${maxW}p]` : title,
                        quality: maxW,
                        referer: playerUrl,
                    };
                }
            } catch {
                // fall through
            }
        }

        return { success: false, error: 'No supported mydaddy.cc or self-hosted video embed found on page' };
    }

    return { success: false, error: `Unsupported URL for mydaddy/hqporner resolver: ${url}` };
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target), 30, 'Mydaddy/HQPorner resolver');
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://mydaddy.cc/video/ab8d64834d9fad5cca';
    console.log(JSON.stringify(await cli(target)));
}
