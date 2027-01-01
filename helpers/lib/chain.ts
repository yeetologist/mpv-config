import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { catalogSchema } from './catalog_schema.ts';
import { compact } from './compact.ts';
import { applyPluginCookieHeader, getPluginAuth, loadCookiesForHost } from './cookies.ts';
import { CookieJar } from './http.ts';
import { writePlaylistFile } from './playlist.ts';
import type {
    DecrypterPlugin,
    DecrypterResult,
    HosterPlugin,
    HosterResult,
    PluginCatalog,
    PluginCatalogEntry,
    PluginContext,
} from './plugin_types.ts';
import { required } from './required.ts';
import * as schema from './schema.ts';

function isHoster(value: unknown): value is HosterPlugin {
    return !!value && typeof value === 'object' && 'resolve' in value && typeof value.resolve === 'function';
}
function isDecrypter(value: unknown): value is DecrypterPlugin {
    return !!value && typeof value === 'object' && 'crawl' in value && typeof value.crawl === 'function';
}
export const MAX_CHAIN_HOPS = 4;

let cachedCatalog: PluginCatalog | null = null;

function defaultCatalogPath(): string {
    return join(dirname(import.meta.path), '..', 'generated', 'jd_catalog.json');
}

export function loadCatalog(catalogPath?: string): PluginCatalog {
    if (cachedCatalog && !catalogPath) return cachedCatalog;
    const p = catalogPath ?? defaultCatalogPath();
    if (!existsSync(p)) {
        const empty: PluginCatalog = {
            generated_at: '',
            hosters: {},
            decrypters: {},
            domainToHoster: {},
            domainToDecrypter: {},
        };
        if (!catalogPath) cachedCatalog = empty;
        return empty;
    }
    const parsed = schema.read(schema.parse(readFileSync(p, 'utf8')), catalogSchema);
    if (!catalogPath) cachedCatalog = parsed;
    return parsed;
}

export function clearCatalogCache(): void {
    cachedCatalog = null;
}

export function normalizeHost(rawUrl: string): string {
    try {
        return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
}

function buildContext(url: string, entry: PluginCatalogEntry, hop: number): PluginContext {
    const host = normalizeHost(url);
    const jar = new CookieJar();
    if (host) loadCookiesForHost(host, jar);
    const auth = getPluginAuth(entry.id);
    applyPluginCookieHeader(auth.cookie, jar);
    return { url, host, jar, entry, hop };
}

function lookupEntry(kind: 'hoster' | 'decrypter', id: string): PluginCatalogEntry | undefined {
    const catalog = loadCatalog();
    const entry = (kind === 'hoster' ? catalog.hosters : catalog.decrypters)[id];
    if (entry) return entry;
    const modulePath = `helpers/plugins/${kind}s/${id}.ts`;
    if (!/^\w+$/.test(id) || !existsSync(join(dirname(import.meta.path), '..', '..', modulePath))) return undefined;
    return { id, kind, engine: 'standalone', modulePath, implemented: true, domains: [], deadDomains: [] };
}

export async function pluginDeadlineSec(kind: 'hoster' | 'decrypter', id: string): Promise<number | undefined> {
    const entry = lookupEntry(kind, id);
    const imp = entry && moduleImportPath(entry);
    if (!imp) return undefined;
    try {
        const mod: unknown = await import(imp);
        if (!schema.isRecord(mod)) return undefined;
        const { deadlineSec } = mod;
        return typeof deadlineSec === 'number' && Number.isFinite(deadlineSec) && deadlineSec > 0
            ? deadlineSec
            : undefined;
    } catch {
        return undefined;
    }
}

function moduleImportPath(entry: PluginCatalogEntry): string | null {
    if (entry.engine !== 'standalone') {
        return `../engines/${entry.engine}.ts`;
    }
    if (entry.modulePath) {
        return `../${entry.modulePath.replace(/^helpers\//, '')}`;
    }
    return null;
}

export async function resolveJdHoster(pluginId: string, rawUrl: string, hop = 0): Promise<HosterResult> {
    const url = rawUrl.trim();
    const entry = lookupEntry('hoster', pluginId);
    if (!entry) {
        return { success: false, error: `Unknown JD hoster plugin: ${pluginId}` };
    }
    if (!entry.implemented) {
        return { success: false, error: `JD hoster '${pluginId}' is not yet ported` };
    }
    const imp = moduleImportPath(entry);
    if (!imp) {
        return { success: false, error: `JD hoster '${pluginId}' has no modulePath` };
    }

    const ctx = buildContext(url, entry, hop);
    try {
        const mod: unknown = await import(imp);
        if (!isHoster(mod)) {
            return { success: false, error: `Module '${imp}' does not export resolve()` };
        }
        return await mod.resolve(ctx);
    } catch (err) {
        return {
            success: false,
            error: `${pluginId}: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
}

export async function resolveJdDecrypter(pluginId: string, rawUrl: string, hop = 0): Promise<DecrypterResult> {
    const url = rawUrl.trim();
    if (hop >= MAX_CHAIN_HOPS) {
        return { success: false, error: `Exceeded max decrypter chain hops (${MAX_CHAIN_HOPS})` };
    }

    const catalog = loadCatalog();
    const entry = lookupEntry('decrypter', pluginId);
    if (!entry) {
        return { success: false, error: `Unknown JD decrypter plugin: ${pluginId}` };
    }
    if (!entry.implemented) {
        return { success: false, error: `JD decrypter '${pluginId}' is not yet ported` };
    }
    const imp = moduleImportPath(entry);
    if (!imp) {
        return { success: false, error: `JD decrypter '${pluginId}' has no modulePath` };
    }

    const ctx = buildContext(url, entry, hop);
    let result: DecrypterResult;
    try {
        const mod: unknown = await import(imp);
        if (!isDecrypter(mod)) {
            return { success: false, error: `Module '${imp}' does not export crawl()` };
        }
        result = await mod.crawl(ctx);
    } catch (err) {
        return {
            success: false,
            error: `${pluginId}: ${err instanceof Error ? err.message : String(err)}`,
        };
    }

    if (!result.success) return result;
    if (result.playlist_file || result.url || result.files) return result;

    const items = (result.items ?? []).filter((it) => it.url && /^https?:\/\//i.test(it.url));
    if (items.length === 0) {
        return { success: false, error: result.error || `${pluginId}: no playable links extracted` };
    }

    if (items.length > 1) {
        const title = result.title || pluginId;
        const playlistFile = writePlaylistFile(title, items);
        return {
            success: true,
            is_folder: true,
            playlist_file: playlistFile,
            title,
            count: items.length,
        };
    }

    const single = required(items[0]);
    const targetHost = normalizeHost(single.url);
    if (targetHost && hop + 1 < MAX_CHAIN_HOPS) {
        const nextDecId = catalog.domainToDecrypter[targetHost];
        if (nextDecId && nextDecId !== pluginId && catalog.decrypters[nextDecId]?.implemented) {
            return resolveJdDecrypter(nextDecId, single.url, hop + 1);
        }
        const nextHostId = catalog.domainToHoster[targetHost];
        if (nextHostId && catalog.hosters[nextHostId]?.implemented) {
            const hostRes = await resolveJdHoster(nextHostId, single.url, hop + 1);
            if (hostRes.success) {
                return compact({
                    ...hostRes,
                    is_folder: false,
                    name: hostRes.name || single.name,
                });
            }
            return hostRes;
        }
    }

    const isDirectMedia = /\.(?:mp4|m3u8|mkv|webm|mpd|flv|ts|mp3|m4a|flac)(?:[?#]|$)/i.test(single.url);
    return compact({
        success: true,
        is_folder: false,
        url: single.url,
        name: single.name || result.title,
        referer: single.referer,
        headers: single.headers,
        handoff_ytdl: !isDirectMedia,
    });
}
