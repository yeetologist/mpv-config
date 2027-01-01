import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unescapeHtml } from './html.ts';
import type { PluginSpec } from './plugin_types.ts';
import { required } from './required.ts';
import * as schema from './schema.ts';
import { decodeHexEscapes, decodeUnicodeEscapes } from './unpack.ts';

const specsSchema = schema.dictionary(
    schema.object({
        regexes: schema.optional(schema.array(schema.text)),
        offlineRegexes: schema.optional(schema.array(schema.text)),
        apiUrls: schema.optional(schema.array(schema.text)),
        jsonKeys: schema.optional(schema.array(schema.text)),
        formMatch: schema.optional(schema.text),
        paginationRegex: schema.optional(schema.text),
        followsRedirect: schema.optional(schema.boolean),
        usesHttpLinks: schema.optional(schema.boolean),
        cookieLoginOnly: schema.optional(schema.boolean),
        hasCaptcha: schema.optional(schema.boolean),
        isAudio: schema.optional(schema.boolean),
        _jd: schema.optional(schema.text),
    }),
);

let cachedSpecs: Record<string, PluginSpec> | null = null;

function defaultSpecsPath(): string {
    return join(dirname(import.meta.path), '..', 'generated', 'jd_plugin_specs.json');
}

export function loadPluginSpecs(specsPath?: string): Record<string, PluginSpec> {
    if (cachedSpecs && !specsPath) return cachedSpecs;
    const p = specsPath ?? defaultSpecsPath();
    if (!existsSync(p)) {
        if (!specsPath) cachedSpecs = {};
        return {};
    }
    const parsed = schema.read(schema.parse(readFileSync(p, 'utf8')), specsSchema);
    if (!specsPath) {
        applySpecOverrides(parsed, join(dirname(import.meta.path), '..', 'spec_overrides'));
        cachedSpecs = parsed;
    }
    return parsed;
}

export function applySpecOverrides(specs: Record<string, PluginSpec>, dir: string): void {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .sort()) {
        const overrides = schema.read(schema.parse(readFileSync(join(dir, f), 'utf8')), specsSchema);
        for (const [key, o] of Object.entries(overrides)) specs[key] = { ...specs[key], ...o };
    }
}

export function getPluginSpec(kind: 'hoster' | 'decrypter', id: string): PluginSpec {
    const specs = loadPluginSpecs();
    return specs[`${kind}:${id}`] ?? {};
}

export function clearPluginSpecsCache(): void {
    cachedSpecs = null;
}

function cleanMatchedUrl(raw: string, baseUrl: string): string | null {
    const cleaned = decodeUnicodeEscapes(decodeHexEscapes(unescapeHtml(raw)))
        .replace(/\\\//g, '/')
        .trim();
    if (!cleaned || cleaned.startsWith('javascript:') || cleaned.startsWith('data:') || cleaned.startsWith('#')) {
        return null;
    }
    if (
        !/^(?:https?:)?\/\//i.test(cleaned) &&
        !cleaned.startsWith('/') &&
        (/\s/.test(cleaned) || !/[/.]/.test(cleaned))
    ) {
        return null;
    }
    try {
        const abs = new URL(cleaned, baseUrl).toString();
        if (!/^https?:\/\//i.test(abs)) return null;
        if (/\.(?:css|js|png|jpg|jpeg|webp|gif|svg|ico|woff2?)(?:[?#]|$)/i.test(abs)) return null;
        return abs;
    } catch {
        return null;
    }
}

export function runSpecRegexes(text: string, regexes: string[] | undefined, baseUrl: string): string[] {
    if (!regexes || regexes.length === 0) return [];
    const out: string[] = [];
    const seen = new Set<string>();

    for (const pat of regexes) {
        let re: RegExp;
        try {
            re = new RegExp(pat, 'gi');
        } catch {
            continue;
        }
        let matchCount = 0;
        for (let m = re.exec(text); m !== null && matchCount < 200; m = re.exec(text)) {
            matchCount++;
            const raw = (m[1] ?? m[0] ?? '').trim();
            const abs = cleanMatchedUrl(raw, baseUrl);
            if (abs && !seen.has(abs)) {
                seen.add(abs);
                out.push(abs);
            }
            if (m[0].length === 0) re.lastIndex++;
        }
    }
    return out;
}

export function extractSpecJsonUrls(text: string, jsonKeys: string[] | undefined, baseUrl: string): string[] {
    if (!jsonKeys || jsonKeys.length === 0) return [];
    const out: string[] = [];
    const seen = new Set<string>();

    for (const key of jsonKeys) {
        const safeKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`["']${safeKey}["']\\s*:\\s*["']([^"'<>\\s]+)["']`, 'gi');
        for (const m of text.matchAll(re)) {
            const abs = cleanMatchedUrl(required(m[1]), baseUrl);
            if (abs && !seen.has(abs)) {
                seen.add(abs);
                out.push(abs);
            }
        }
    }
    return out;
}

export function matchesOfflineSpec(html: string, offlineRegexes: string[] | undefined): boolean {
    if (!offlineRegexes || offlineRegexes.length === 0) return false;
    for (const pat of offlineRegexes) {
        try {
            if (new RegExp(pat, 'i').test(html)) return true;
        } catch {}
    }
    return false;
}
