/**
 * Shared HTTP utilities: default browser User-Agent, timeout-aware fetch,
 * and a lightweight CookieJar for multi-step resolver flows.
 */

export const DEFAULT_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface FetchOptions extends Omit<RequestInit, 'headers'> {
    headers?: Record<string, string>;
    timeoutMs?: number;
    jar?: CookieJar;
    maxRedirects?: number;
}

export class CookieJar {
    private cookies = new Map<string, string>();

    setFromHeader(setCookieValue: string): void {
        const firstPart = setCookieValue.split(';')[0]?.trim();
        if (!firstPart) return;
        const eq = firstPart.indexOf('=');
        if (eq <= 0) return;
        const name = firstPart.slice(0, eq).trim();
        const val = firstPart.slice(eq + 1).trim();
        this.cookies.set(name, val);
    }

    setFromResponse(resp: Response): void {
        const getSetCookie = (resp.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
        if (typeof getSetCookie === 'function') {
            for (const c of getSetCookie.call(resp.headers)) {
                this.setFromHeader(c);
            }
            return;
        }
        const single = resp.headers.get('set-cookie');
        if (single) {
            for (const part of single.split(/,(?=[^;]+=)/)) {
                this.setFromHeader(part);
            }
        }
    }

    set(name: string, value: string): void {
        this.cookies.set(name, value);
    }

    get(name: string): string | undefined {
        return this.cookies.get(name);
    }

    toHeader(): string {
        return Array.from(this.cookies.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
    }

    get size(): number {
        return this.cookies.size;
    }
}

export async function fetchWithTimeout(url: string, opts: FetchOptions = {}): Promise<Response> {
    const { headers = {}, timeoutMs = 15000, jar, maxRedirects = 10, redirect, ...rest } = opts;

    const mergedHeaders: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        ...headers,
    };

    if (!jar) {
        return fetch(url, {
            ...rest,
            headers: mergedHeaders,
            redirect: redirect ?? 'follow',
            signal: AbortSignal.timeout(timeoutMs),
        });
    }

    // Manual redirect loop so cookies are captured and forwarded across hops
    let currentUrl = url;
    let currentMethod = (rest.method ?? 'GET').toUpperCase();
    let currentBody = rest.body;
    const follow = (redirect ?? 'follow') === 'follow';

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const hopHeaders: Record<string, string> = { ...mergedHeaders };
        const cookieStr = jar.toHeader();
        if (cookieStr) {
            hopHeaders.Cookie = hopHeaders.Cookie ? `${hopHeaders.Cookie}; ${cookieStr}` : cookieStr;
        }

        const resp = await fetch(currentUrl, {
            ...rest,
            method: currentMethod,
            body: currentBody,
            headers: hopHeaders,
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs),
        });
        jar.setFromResponse(resp);

        if (!follow) return resp;

        const loc = resp.headers.get('location');
        if (loc && resp.status >= 300 && resp.status < 400) {
            currentUrl = new URL(loc, currentUrl).toString();
            if (resp.status === 301 || resp.status === 302 || resp.status === 303) {
                currentMethod = 'GET';
                currentBody = undefined;
            }
            continue;
        }

        return resp;
    }

    throw new Error(`Too many redirects (${maxRedirects}) fetching ${url}`);
}

export async function fetchText(
    url: string,
    opts: FetchOptions = {},
): Promise<{ status: number; url: string; text: string; headers: Headers }> {
    const resp = await fetchWithTimeout(url, opts);
    const text = await resp.text();
    return { status: resp.status, url: resp.url || url, text, headers: resp.headers };
}

export async function fetchJson<T = unknown>(
    url: string,
    opts: FetchOptions = {},
): Promise<{ status: number; url: string; data: T }> {
    const resp = await fetchWithTimeout(url, {
        ...opts,
        headers: { Accept: 'application/json', ...(opts.headers ?? {}) },
    });
    const text = await resp.text();
    if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} from ${url}: ${text.slice(0, 200)}`);
    }
    return { status: resp.status, url: resp.url || url, data: JSON.parse(text) as T };
}
