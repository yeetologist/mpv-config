import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compact } from '../../lib/compact.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';
import '../../lib/env.ts';
import { isReservedDomain, isValidDomain } from '../../jd_catalog_builder.ts';
import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export const REALDEBRID_API_BASE = 'https://api.real-debrid.com/rest/1.0';

function parseApiKeyFromText(text: string): string {
    if (!text) return '';
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));

    for (const line of lines) {
        const m = /^(?:REALDEBRID_API_KEY|API_KEY|TOKEN|KEY)\s*=\s*([A-Za-z0-9]{20,})/i.exec(line);
        if (m?.[1]) return m[1];
    }
    for (const line of lines) {
        const m = /^([A-Za-z0-9]{20,})$/.exec(line);
        if (m?.[1]) return m[1];
    }
    const fallback = /[A-Za-z0-9]{20,}/.exec(text);
    return fallback ? fallback[0] : '';
}

function getRealDebridApiKey(): string {
    const { REALDEBRID_KEY_FILE, APPDATA, REALDEBRID_API_KEY } = process.env;

    const candidates = [
        ...(REALDEBRID_KEY_FILE ? [REALDEBRID_KEY_FILE] : []),
        join(APPDATA || '', 'mpv', 'realdebrid_key.txt'),
        join(dirname(import.meta.path), '..', '..', '..', 'realdebrid_key.txt'),
    ];
    for (const p of candidates) {
        if (existsSync(p)) {
            try {
                const parsed = parseApiKeyFromText(readFileSync(p, 'utf8'));
                if (parsed) return parsed;
            } catch {}
        }
    }
    const envVal = (REALDEBRID_API_KEY || '').trim();
    return envVal ? parseApiKeyFromText(envVal) : '';
}

function getCandidatePasswords(url: string): string[] {
    const { APPDATA } = process.env;

    const passwords: string[] = [];
    const m = /[#&]password=([^&#]+)/i.exec(url);
    if (m) {
        passwords.push(decodeURIComponent(required(m[1])));
    } else {
        try {
            const frag = new URL(url).hash.replace(/^#/, '');
            if (frag && !frag.startsWith('fileId=') && !frag.startsWith('file=') && !frag.startsWith('mpv')) {
                passwords.push(decodeURIComponent(frag));
            }
        } catch {}
    }

    const pwFile = join(APPDATA || '', 'mpv', 'passwords.txt');
    if (existsSync(pwFile)) {
        try {
            for (const rawLine of readFileSync(pwFile, 'utf8').split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line || line.startsWith('#')) continue;
                const colon = line.indexOf(':');
                if (colon !== -1) {
                    const prefix = line.slice(0, colon);
                    const pw = line.slice(colon + 1).trim();
                    if (url.toLowerCase().includes(prefix.toLowerCase())) passwords.push(pw);
                } else {
                    passwords.push(line);
                }
            }
        } catch {}
    }
    return Array.from(new Set(passwords));
}

function isDir(p: string): boolean {
    try {
        return statSync(p).isDirectory();
    } catch {
        return false;
    }
}

function findLocalMountFile(filename: string): string | null {
    const { REALDEBRID_WEBDAV_DRIVES, REALDEBRID_VFS_CACHE_DIR, ALLDEBRID_VFS_CACHE_DIR } = process.env;

    if (!filename) return null;
    const webdavDrives = (REALDEBRID_WEBDAV_DRIVES || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const vfsCacheRoot = (REALDEBRID_VFS_CACHE_DIR || ALLDEBRID_VFS_CACHE_DIR || '').trim();

    for (const drive of webdavDrives) {
        if (!isDir(drive)) continue;
        const cLink = join(drive, 'links', filename);
        if (existsSync(cLink)) return cLink;
        if (vfsCacheRoot) {
            const vfsTorrents = join(vfsCacheRoot, 'realdebrid', 'torrents');
            if (isDir(vfsTorrents)) {
                try {
                    for (const entry of readdirSync(vfsTorrents, { withFileTypes: true })) {
                        if (entry.isDirectory()) {
                            const cand = join(drive, 'torrents', entry.name, filename);
                            if (existsSync(cand)) return cand;
                        }
                    }
                } catch {}
            }
        }
    }
    return null;
}

export async function resolveUrl(link: string, apiKeyArg?: string): Promise<ResolverResult> {
    const apiKey = apiKeyArg || getRealDebridApiKey();
    if (!apiKey) {
        return {
            success: false,
            error: 'No Real-Debrid API key found (set REALDEBRID_API_KEY, REALDEBRID_KEY_FILE, or place realdebrid_key.txt in mpv dir)',
        };
    }

    const candidates = getCandidatePasswords(link);
    const attempts: (string | null)[] = candidates.length > 0 ? [...candidates, null] : [null];
    let lastError = '';
    let passwordRequired = false;

    for (const pw of attempts) {
        const body = new URLSearchParams({ link });
        if (pw) body.set('password', pw);

        try {
            const resp = await fetchWithTimeout(`${REALDEBRID_API_BASE}/unrestrict/link`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'User-Agent': 'mpv-realdebrid-resolver/1.0',
                },
                body: body.toString(),
                timeoutMs: 25000,
            });
            const data = schema.read(
                await schema.response(resp).catch(() => ({})),
                schema.object({
                    id: schema.optional(schema.text),
                    filename: schema.optional(schema.text),
                    filesize: schema.optional(schema.number),
                    download: schema.optional(schema.text),
                    link: schema.optional(schema.text),
                    error: schema.optional(schema.text),
                    error_code: schema.optional(schema.number),
                }),
            );
            if (resp.ok && data.download) {
                const filename = data.filename || '';
                const localPath = findLocalMountFile(filename);
                return {
                    success: true,
                    url: localPath || data.download,
                    filename,
                    filesize: data.filesize || 0,
                    id: data.id || '',
                };
            }
            const errMsg = data.error || `HTTP ${resp.status}: ${resp.statusText}`;
            const errCode = data.error_code;
            lastError = errCode !== undefined ? `${errCode}: ${errMsg}` : errMsg;
            if (errCode === 29 || /password/i.test(errMsg)) {
                passwordRequired = true;
            } else {
                break;
            }
        } catch (err) {
            lastError = `Request failed: ${err instanceof Error ? err.message : String(err)}`;
            break;
        }
    }

    return {
        success: false,
        error: lastError || 'Failed to unlock Real-Debrid link',
        ...(passwordRequired ? { password_required: true } : {}),
    };
}

export function parseRealDebridDomainsPayload(payload: unknown): string[] {
    if (!Array.isArray(payload)) return [];
    const out = new Set<string>();
    for (const raw of payload) {
        if (typeof raw !== 'string') continue;
        const d = raw
            .trim()
            .toLowerCase()
            .replace(/^www\./, '');
        if (!isValidDomain(d) || isReservedDomain(d)) continue;
        out.add(d);
    }
    return Array.from(out).sort();
}

export async function fetchSupportedHosts(): Promise<{
    success: boolean;
    domains: string[];
    count: number;
    error?: string;
}> {
    try {
        const resp = await fetchWithTimeout(`${REALDEBRID_API_BASE}/hosts/domains`, {
            headers: { 'User-Agent': 'mpv-realdebrid-resolver/1.0' },
            timeoutMs: 15000,
        });
        if (!resp.ok) {
            return { success: false, domains: [], count: 0, error: `HTTP ${resp.status}: ${resp.statusText}` };
        }
        const json = await schema.response(resp);
        const domains = parseRealDebridDomainsPayload(json);
        return { success: true, domains, count: domains.length };
    } catch (err) {
        return {
            success: false,
            domains: [],
            count: 0,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}

export function renderRealDebridHostsLua(domains: string[], generatedAtSec = Math.floor(Date.now() / 1000)): string {
    const lines = [
        'return {',
        `    generated_at = ${generatedAtSec},`,
        '    DOMAINS = {',
        ...domains.map((d) => `        ["${d.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"] = true,`),
        '    },',
        '}',
        '',
    ];
    return lines.join('\n');
}

export async function refreshRealDebridHostsCache(
    mpvDir: string,
    force = false,
): Promise<{ updated: boolean; count: number; error?: string }> {
    const { REALDEBRID_HOSTS_TTL_HOURS } = process.env;

    const modDir = join(mpvDir, 'script-modules');
    mkdirSync(modDir, { recursive: true });
    const cachePath = join(modDir, 'realdebrid_hosts_cache.lua');
    const ttlHours = Number.parseFloat(REALDEBRID_HOSTS_TTL_HOURS || '24') || 24;
    const ttlSec = Math.max(1, ttlHours) * 3600;

    if (!force && existsSync(cachePath)) {
        try {
            const existing = readFileSync(cachePath, 'utf8');
            const m = /generated_at\s*=\s*(\d+)/.exec(existing);
            if (m) {
                const age = Math.floor(Date.now() / 1000) - Number.parseInt(required(m[1]), 10);
                if (age >= 0 && age < ttlSec) {
                    const count = (existing.match(/\]\s*=\s*true,/g) ?? []).length;
                    return { updated: false, count };
                }
            }
        } catch {}
    }

    const res = await fetchSupportedHosts();
    if (!res.success) {
        return compact({ updated: false, count: 0, error: res.error });
    }
    writeFileSync(cachePath, renderRealDebridHostsLua(res.domains), 'utf8');
    return { updated: true, count: res.count };
}

export const deadlineSec = 45;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    if (process.argv.length < 3) {
        console.log(JSON.stringify({ success: false, error: 'No link provided' }));
        process.exit(1);
    }
    const targetUrl = required(process.argv[2]);
    console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(targetUrl), deadlineSec, 'RealDebridCom')));
}
