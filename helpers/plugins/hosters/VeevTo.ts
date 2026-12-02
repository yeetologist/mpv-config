/**
 * VeevTo resolver (veev.to; dead: doods.to).
 * Port of JDownloader's hoster/VeevTo.java:230-258,283-417 (`getEmbedDllink`).
 * The embed page hides the sources behind an obfuscated `window._vvto[...]` token:
 * JD reverses it (R), splits the result into transform step counts (buildArray) and
 * calls `/dl?op=player_api&cmd=gi`, then decodes `file.dv[0].s` with L(R(...), steps).
 * Falls back to generic media extraction + the shared XFS engine when the token/API is absent.
 */
import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const OFFLINE_RE = /<title>Watch video - Veev\.to<\/title>|>\s*File not found/i;

interface VeevPlayerPayload {
    status?: string;
    file?: { dv?: Array<{ s?: string }> };
}

/** JD-SYNC hoster/VeevTo.java:202-204 - Character.getNumericValue(char). */
function jsInt(ch: string): number {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) return code - 48;
    const lower = ch.toLowerCase();
    if (lower >= 'a' && lower <= 'z') return lower.charCodeAt(0) - 87;
    return -1;
}

/** JD-SYNC hoster/VeevTo.java:206-223 - split the token into per-round transform steps. */
export function buildArray(encoded: string): number[][] {
    const chars = [...encoded];
    let index = 0;
    const take = (): string => {
        if (index >= chars.length) throw new Error('VeevTo: truncated player token');
        return chars[index++];
    };
    const out: number[][] = [];
    let count = jsInt(take());
    while (count > 0) {
        const current: number[] = [];
        for (let i = 0; i < count; i++) current.unshift(jsInt(take()));
        out.push(current);
        count = jsInt(take());
    }
    return out;
}

/** JD-SYNC hoster/VeevTo.java:358-360 - string reverse. */
export function T(j: string): string {
    return [...j].reverse().join('');
}

function parseIntHex(s: string): number | null {
    let result = 0;
    let hasDigit = false;
    for (const c of s) {
        const digit = Number.parseInt(c, 16);
        if (Number.isNaN(digit)) break;
        result = result * 16 + digit;
        hasDigit = true;
    }
    return hasDigit ? result : null;
}

/** JD-SYNC hoster/VeevTo.java:303-313 - hex string -> numeric array (JS parseInt(str, 16) semantics). */
export function p(j: string): Array<number | 'NaN'> {
    const out: Array<number | 'NaN'> = [];
    for (let d = 0; d < j.length; d += 2) {
        const sub = j.substring(d, Math.min(d + 2, j.length));
        const parsed = parseIntHex(sub);
        out.push(parsed === null ? 'NaN' : parsed);
    }
    return out;
}

/** JD-SYNC hoster/VeevTo.java:283-298 - percent-encode each byte (JS decodeURIComponent). */
export function a(items: Array<number | 'NaN'>): string {
    let k = '';
    for (const item of items) {
        if (item === 'NaN') {
            k += '%0NaN';
            continue;
        }
        const d = item.toString(16);
        k += item < 16 ? `%0${d}` : `%${d}`;
    }
    return decodeUriComponentLoose(k);
}

/** JD-SYNC hoster/VeevTo.java:331-354 - lenient decodeURIComponent (leaves bad sequences untouched). */
function decodeUriComponentLoose(encoded: string): string {
    let out = '';
    for (let i = 0; i < encoded.length; i++) {
        const c = encoded[i];
        if (c === '%' && i + 2 < encoded.length) {
            const hex = encoded.slice(i + 1, i + 3);
            if (/^[0-9a-f]{2}$/i.test(hex)) {
                out += String.fromCharCode(Number.parseInt(hex, 16));
                i += 2;
                continue;
            }
        }
        out += c;
    }
    return out;
}

/** JD-SYNC hoster/VeevTo.java:363-371 - apply the per-round reverse/decode transform. */
export function L(j: string, steps: number[]): string {
    let d = j;
    for (const step of steps) {
        if (step === 1) d = T(d);
        d = a(p(d)).replace('dXRmOA==', '');
    }
    return d;
}

/**
 * JD-SYNC hoster/VeevTo.java:374-416 - token unscrambler. For ASCII input every
 * character is < 256, so the JS dictionary branch is dead and R is an identity
 * concatenation; the numeric fallback is kept for completeness.
 */
export function R(j: string): string {
    if (!j) return '';
    const k = [...j];
    let c = k[0];
    let m = c;
    const u: string[] = [c];
    const dict = new Map<number | string, string>();
    dict.set('y', m + c);
    let y = 256;
    for (let g = 1; g < k.length; g++) {
        const code = k[g].charCodeAt(0);
        let i: string;
        if (code < 256) i = k[g];
        else if (dict.has(code)) i = dict.get(code) as string;
        else i = m + c;
        u.push(i);
        c = i.charAt(0);
        dict.set(y, m + c);
        y++;
        m = i;
    }
    return u.join('');
}

/** JD-SYNC hoster/VeevTo.java:242-256 - decode `file.dv[0].s` with the token's first step array. */
export function decodeVeevPlayerSource(encodedFc: string, rawSource: string): string | null {
    const steps = buildArray(R(encodedFc))[0];
    if (!steps) return null;
    return L(R(rawSource), steps) || null;
}

/** JD-SYNC hoster/VeevTo.java:233 - `window._vvto [ <word> ] = "<token>"`. */
export function extractVeevToken(html: string): string | null {
    return /window\._vvto\s*\[\s*\w+\s*\]\s*=\s*"([^"]+)"/.exec(html)?.[1] ?? null;
}

/** JD-SYNC hoster/VeevTo.java:238 - file code from the embed (/e/<code>) or download (/d/<code>) path. */
export function extractVeevFileCode(url: string): string | null {
    try {
        return /\/(?:e|d)\/([A-Za-z0-9]+)/i.exec(new URL(url).pathname)?.[1] ?? null;
    } catch {
        return null;
    }
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const origin = new URL(ctx.url).origin;
    const fileCode = extractVeevFileCode(ctx.url);
    const embedUrl = fileCode ? `${origin}/e/${fileCode}` : ctx.url;

    try {
        const resp = await fetchWithTimeout(embedUrl, {
            jar: ctx.jar,
            headers: { 'User-Agent': DEFAULT_USER_AGENT },
            timeoutMs: 15000,
        });
        if (resp.ok) {
            const pageUrl = resp.url || embedUrl;
            const html = await resp.text();
            if (OFFLINE_RE.test(html)) {
                return { success: false, error: `${ctx.entry.id}: file offline or deleted` };
            }
            const title = extractPageTitle(html);
            const token = extractVeevToken(html);
            if (token && fileCode) {
                const ch = R(token);
                const steps = buildArray(ch)[0];
                if (steps) {
                    const query = `file_code=${fileCode}&r=&ch=${encodeURIComponent(ch)}&ie=1`;
                    const apiUrl = new URL(`/dl?op=player_api&cmd=gi&${query}`, pageUrl).toString();
                    const apiResp = await fetchWithTimeout(apiUrl, {
                        jar: ctx.jar,
                        headers: {
                            'User-Agent': DEFAULT_USER_AGENT,
                            Referer: pageUrl,
                            'X-Requested-With': 'XMLHttpRequest',
                        },
                        timeoutMs: 12000,
                    });
                    if (apiResp.ok) {
                        const payload = JSON.parse(await apiResp.text()) as VeevPlayerPayload;
                        const rawSource = payload.status === 'success' ? payload.file?.dv?.[0]?.s : undefined;
                        if (rawSource) {
                            const source = L(R(rawSource), steps);
                            if (source) {
                                return {
                                    success: true,
                                    url: source,
                                    name: title,
                                    referer: pageUrl,
                                    headers: { Referer: pageUrl },
                                };
                            }
                        }
                    }
                }
            }
            const candidates = extractMediaCandidates(html, pageUrl);
            if (candidates.length > 0) {
                return { success: true, url: candidates[0].url, name: title, referer: pageUrl };
            }
        }
    } catch {
        // fall through to the shared XFS flow
    }

    return resolveXfs(ctx);
}
