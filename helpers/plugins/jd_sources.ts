/**
 * Shared JDownloader "best quality" pick for player `sources` lists (HogTv, HqwoCc, JavhdCom, JizzbunkerCom, MilfzrCom).
 * JD keeps the entry with the highest label; the first entry wins ties. `.m3u8` entries and labels it cannot read are
 * skipped. JS-style literals are read by regex and JSON by JSON.parse, so remote script text is never evaluated.
 */
import { runSpecRegexes } from '../lib/spec_loader.ts';

export interface JdSourceEntry {
    url?: unknown;
    label?: unknown;
}

function jsField(obj: string, key: string): unknown {
    const m = new RegExp(`["']?${key}["']?\\s*:\\s*(?:"([^"]*)"|'([^']*)'|(-?[\\d.]+)|([^,}\\s]+))`).exec(obj);
    if (!m) return undefined;
    if (m[3] !== undefined) return Number(m[3]);
    return m[1] ?? m[2] ?? m[4];
}

/** Object literals of a JS array such as `[{file:'a.mp4',label:720}]`. */
export function jsSourceEntries(arrayText: string, urlKey: string): JdSourceEntry[] {
    return [...arrayText.matchAll(/\{[^{}]*\}/g)].map((m) => ({
        url: jsField(m[0], urlKey),
        label: jsField(m[0], 'label'),
    }));
}

/** Entries of a parsed JSON array; non-object items are ignored. */
export function jsonSourceEntries(list: unknown, urlKey: string): JdSourceEntry[] {
    if (!Array.isArray(list)) return [];
    return list
        .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
        .map((e) => ({ url: e[urlKey], label: e.label }));
}

function labelQuality(label: unknown, full: boolean): number {
    if (typeof label === 'number') return label;
    if (typeof label !== 'string') return 0;
    const m = /^(\d+)p/.exec(label);
    if (m) return Number(m[1]);
    return full && label.toLowerCase() === 'full' ? 10000 : 0;
}

/** Raw URL of the highest-labelled non-HLS entry (JD: "BEST handling for multiple video source"). */
export function pickBestJdSource(entries: JdSourceEntry[], full = false): string | undefined {
    let best: string | undefined;
    let bestQuality = 0;
    for (const e of entries) {
        const quality = labelQuality(e.label, full);
        if (typeof e.url !== 'string' || !e.url || quality === 0 || e.url.includes('.m3u8')) continue;
        if (quality > bestQuality) {
            bestQuality = quality;
            best = e.url;
        }
    }
    return best;
}

/** Joins a possibly relative value onto its page URL; undefined when that is not a URL. */
export function absoluteUrl(raw: string, base: string): string | undefined {
    try {
        return new URL(raw, base).toString();
    } catch {
        return undefined;
    }
}

/** First capture of a JD regex, run through the spec loader (entities decoded, http(s) only). */
export function firstSpecUrl(text: string, pattern: RegExp, base: string): string | undefined {
    return runSpecRegexes(text, [pattern.source], base)[0];
}
