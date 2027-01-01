import { extractMediaCandidates, extractPageTitle } from '../../engines/generic_media.ts';
import { resolve as resolveXfs } from '../../engines/xfs.ts';
import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const OFFLINE_RE = /<title>Watch video - Veev\.to<\/title>|>\s*File not found/i;

function jsInt(ch: string): number {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) return code - 48;
    const lower = ch.toLowerCase();
    if (lower >= 'a' && lower <= 'z') return lower.charCodeAt(0) - 87;
    return -1;
}

export function buildArray(encoded: string): number[][] {
    const chars = [...encoded];
    let index = 0;
    const take = (): string => {
        if (index >= chars.length) throw new Error('VeevTo: truncated player token');
        return required(chars[index++]);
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

export function p(j: string): Array<number | 'NaN'> {
    const out: Array<number | 'NaN'> = [];
    for (let d = 0; d < j.length; d += 2) {
        const sub = j.substring(d, Math.min(d + 2, j.length));
        const parsed = parseIntHex(sub);
        out.push(parsed === null ? 'NaN' : parsed);
    }
    return out;
}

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

export function L(j: string, steps: number[]): string {
    let d = j;
    for (const step of steps) {
        if (step === 1) d = T(d);
        d = a(p(d)).replace('dXRmOA==', '');
    }
    return d;
}

export function R(j: string): string {
    if (!j) return '';
    const k = [...j];
    let c = required(k[0]);
    let m = c;
    const u: string[] = [c];
    const dict = new Map<number | string, string>();
    dict.set('y', m + c);
    let y = 256;
    for (let g = 1; g < k.length; g++) {
        const char = required(k[g]);
        const code = char.charCodeAt(0);
        let i: string;
        if (code < 256) i = char;
        else i = dict.get(code) ?? m + c;
        u.push(i);
        c = i.charAt(0);
        dict.set(y, m + c);
        y++;
        m = i;
    }
    return u.join('');
}

export function decodeVeevPlayerSource(encodedFc: string, rawSource: string): string | null {
    const steps = buildArray(R(encodedFc))[0];
    if (!steps) return null;
    return L(R(rawSource), steps) || null;
}

export function extractVeevToken(html: string): string | null {
    return /window\._vvto\s*\[\s*\w+\s*\]\s*=\s*"([^"]+)"/.exec(html)?.[1] ?? null;
}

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
                        const payload = schema.read(
                            schema.parse(await apiResp.text()),
                            schema.object({
                                status: schema.optional(schema.text),
                                file: schema.optional(
                                    schema.object({
                                        dv: schema.optional(
                                            schema.array(schema.object({ s: schema.optional(schema.text) })),
                                        ),
                                    }),
                                ),
                            }),
                        );
                        const rawSource = payload.status === 'success' ? payload.file?.dv?.[0]?.s : undefined;
                        if (rawSource) {
                            const source = L(R(rawSource), steps);
                            if (source) {
                                return compact({
                                    success: true,
                                    url: source,
                                    name: title,
                                    referer: pageUrl,
                                    headers: { Referer: pageUrl },
                                });
                            }
                        }
                    }
                }
            }
            const candidates = extractMediaCandidates(html, pageUrl);
            if (candidates.length > 0) {
                return compact({ success: true, url: required(candidates[0]).url, name: title, referer: pageUrl });
            }
        }
    } catch {}

    return resolveXfs(ctx);
}
