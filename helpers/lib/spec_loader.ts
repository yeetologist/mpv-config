/**
 * Lazy-cached loader and runtime helpers for Java-extracted per-plugin specs
 * (`helpers/generated/jd_plugin_specs.json`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { unescapeHtml } from './html.ts';
import type { PluginSpec } from './plugin_types.ts';
import { decodeHexEscapes, decodeUnicodeEscapes } from './unpack.ts';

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
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as Record<string, PluginSpec>;
    if (!specsPath) {
        applySpecOverrides(parsed, join(dirname(import.meta.path), '..', 'spec_overrides'));
        cachedSpecs = parsed;
    }
    return parsed;
}

/**
 * Hand-verified fixes from `helpers/spec_overrides/*.json` (same `kind:Id` keys) survive
 * `jd_sync --build-catalog`; each override field replaces the generated field.
 */
export function applySpecOverrides(specs: Record<string, PluginSpec>, dir: string): void {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .sort()) {
        const overrides = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, PluginSpec>;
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
    // A capture that isn't URL-shaped (title, username, slug) must not become a relative "stream" URL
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

/**
 * Run Java-extracted regexes against HTML/JS text and collect normalized HTTP URLs.
 */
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
            // Prefer first capturing group if present, else full match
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

/**
 * Extract HTTP URLs associated with Java-extracted JSON keys from inline JS/JSON text.
 */
export function extractSpecJsonUrls(text: string, jsonKeys: string[] | undefined, baseUrl: string): string[] {
    if (!jsonKeys || jsonKeys.length === 0) return [];
    const out: string[] = [];
    const seen = new Set<string>();

    for (const key of jsonKeys) {
        const safeKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`["']${safeKey}["']\\s*:\\s*["']([^"'<>\\s]+)["']`, 'gi');
        for (const m of text.matchAll(re)) {
            const abs = cleanMatchedUrl(m[1], baseUrl);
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
        } catch {
            // ignore
        }
    }
    return false;
}
