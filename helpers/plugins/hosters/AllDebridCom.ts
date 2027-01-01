import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compact } from '../../lib/compact.ts';
import { required } from '../../lib/required.ts';
import { adHosts, adResponse } from '../../lib/resolver_schemas.ts';
import * as schema from '../../lib/schema.ts';
import '../../lib/env.ts';
import { isReservedDomain, isValidDomain } from '../../jd_catalog_builder.ts';
import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export const ALLDEBRID_API_BASE = 'https://api.alldebrid.com/v4.1';

function parseApiKeyFromText(text: string): string {
    if (!text) return '';
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'));

    for (const line of lines) {
        const m = /^(?:ACCOUNT_?|KEY_?)?(?:A|1)\s*=\s*([A-Za-z0-9]{20})/i.exec(line);
        if (m) return required(m[1]);
    }
    for (const line of lines) {
        const m = /^([A-Za-z0-9]{20})$/.exec(line);
        if (m) return required(m[1]);
    }
    const fallback = /[A-Za-z0-9]{20}/.exec(text);
    return fallback ? fallback[0] : '';
}

function getAllDebridApiKey(): string {
    const { APPDATA, ALLDEBRID_KEY_FILE, ALLDEBRID_API_KEY } = process.env;
    const candidates = [
        ...(ALLDEBRID_KEY_FILE ? [ALLDEBRID_KEY_FILE] : []),
        join(APPDATA || '', 'mpv', 'alldebrid_key.txt'),
        join(dirname(import.meta.path), '..', '..', '..', 'alldebrid_key.txt'),
    ];
    for (const p of candidates) {
        if (existsSync(p)) {
            try {
                const parsed = parseApiKeyFromText(readFileSync(p, 'utf8'));
                if (parsed) return parsed;
            } catch {}
        }
    }
    const envVal = (ALLDEBRID_API_KEY || '').trim();
    return envVal ? parseApiKeyFromText(envVal) : '';
}

function getCandidatePasswords(url: string): string[] {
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

    const { APPDATA } = process.env;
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

export async function resolveUrl(link: string, apiKeyArg?: string): Promise<ResolverResult> {
    const apiKey = apiKeyArg || getAllDebridApiKey();
    if (!apiKey) {
        return {
            success: false,
            error: 'No AllDebrid API key found (set ALLDEBRID_API_KEY, ALLDEBRID_KEY_FILE, or place alldebrid_key.txt in mpv dir)',
        };
    }

    const cleanLink =
        link.includes('mega.nz') || link.includes('mega.co.nz')
            ? link.replace(/[#&]password=[^&#]+/g, '')
            : link.replace(/#[\s\S]*$/, '');

    const candidatePasswords = getCandidatePasswords(link);
    const passwordsToTry: (string | null)[] = candidatePasswords.length > 0 ? candidatePasswords : [null];

    const headers: Record<string, string> = {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'mpv-alldebrid-resolver/1.0',
    };

    let lastError: string | null = null;
    let passwordRequired = false;
    for (const pw of passwordsToTry) {
        const params = new URLSearchParams({ link: cleanLink });
        if (pw) params.set('password', pw);

        try {
            const resp = await fetchWithTimeout(`${ALLDEBRID_API_BASE}/link/unlock?agent=mpv`, {
                method: 'POST',
                body: params.toString(),
                headers,
                timeoutMs: 15000,
            });
            const text = await resp.text();
            if (!resp.ok) {
                try {
                    const errJson = schema.read(schema.parse(text), adResponse);
                    const err = errJson.error ?? {};
                    lastError = `${err.code || 'HTTP_ERROR'}: ${err.message || resp.statusText}`;
                } catch {
                    lastError = `HTTP Error ${resp.status}: ${resp.statusText}`;
                }
                break;
            }

            const res = schema.read(schema.parse(text), adResponse);
            if (res.status === 'success') {
                const d = res.data ?? {};
                let dlLink = d.link;
                let filename = d.filename || 'AllDebrid Stream';
                let filesize = d.filesize ?? 0;
                const linkId = d.id;
                const delayedId = d.delayed;

                if (delayedId && !dlLink) {
                    const pollStart = Date.now();
                    while (Date.now() - pollStart < 6000) {
                        await Bun.sleep(1500);
                        try {
                            const pollResp = await fetchWithTimeout(`${ALLDEBRID_API_BASE}/link/delayed?agent=mpv`, {
                                method: 'POST',
                                body: new URLSearchParams({ id: String(delayedId) }).toString(),
                                headers,
                                timeoutMs: 10000,
                            });
                            const pollRes = schema.read(await schema.response(pollResp), adResponse);
                            if (pollRes.status === 'success' && pollRes.data?.status === 2) {
                                dlLink = pollRes.data.link;
                                filename = pollRes.data.filename || filename;
                                filesize = pollRes.data.filesize || filesize;
                                break;
                            }
                        } catch {}
                    }
                }

                if (!dlLink && d.streams && d.streams.length > 0 && linkId) {
                    const bestStream = d.streams.reduce((best, cur) =>
                        (cur.qualityRank ?? 0) > (best.qualityRank ?? 0) ? cur : best,
                    );
                    if (bestStream?.id) {
                        try {
                            const sResp = await fetchWithTimeout(`${ALLDEBRID_API_BASE}/link/streaming?agent=mpv`, {
                                method: 'POST',
                                body: new URLSearchParams({ id: linkId, stream: bestStream.id }).toString(),
                                headers,
                                timeoutMs: 10000,
                            });
                            const sRes = schema.read(await schema.response(sResp), adResponse);
                            if (sRes.status === 'success') {
                                dlLink = sRes.data?.link;
                            }
                        } catch (pollErr) {
                            lastError = `delayed poll failed: ${pollErr instanceof Error ? pollErr.message : String(pollErr)}`;
                        }
                    }
                }

                if (!dlLink) {
                    if (delayedId) {
                        return {
                            success: false,
                            error: `AllDebrid is still caching this file (delayed id: ${delayedId}); ${lastError || 'no poll result'}. Retry in a few moments.`,
                        };
                    }
                    return { success: false, error: 'AllDebrid succeeded but returned no download link' };
                }

                let streamUrl = dlLink;
                const { ALLDEBRID_WEBDAV_DRIVES, ALLDEBRID_VFS_CACHE_DIR } = process.env;
                const webdavDrives = (ALLDEBRID_WEBDAV_DRIVES || '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                const vfsCacheRoot = (ALLDEBRID_VFS_CACHE_DIR || '').trim();
                for (const [idx, drive] of webdavDrives.entries()) {
                    if (!isDir(drive)) continue;
                    const cLink = join(drive, 'links', filename);
                    if (existsSync(cLink)) {
                        streamUrl = cLink;
                        break;
                    }
                    if (vfsCacheRoot) {
                        const remoteName = `alldebrid_${idx + 1}`;
                        const vfsDir = join(vfsCacheRoot, remoteName, 'magnets');
                        if (isDir(vfsDir)) {
                            try {
                                for (const entry of readdirSync(vfsDir, { withFileTypes: true })) {
                                    if (entry.isDirectory()) {
                                        const cand = join(drive, 'magnets', entry.name, filename);
                                        if (existsSync(cand)) {
                                            streamUrl = cand;
                                            break;
                                        }
                                    }
                                }
                                if (streamUrl !== dlLink) break;
                            } catch {}
                        }
                    }
                }

                return {
                    success: true,
                    url: streamUrl,
                    filename,
                    filesize,
                    id: linkId,
                };
            }

            const err = res.error ?? {};
            const code = err.code || 'UNKNOWN_ERROR';
            const msg = err.message || 'Failed to unlock link';
            lastError = `${code}: ${msg}`;
            if (code === 'LINK_PASSWORD_PROTECTED') {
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
        error: lastError || 'Failed to unlock AllDebrid link',
        ...(passwordRequired ? { password_required: true } : {}),
    };
}

export interface AdHostEntry {
    domain?: string;
    domains?: string[];
    status?: boolean;
}

export interface AdHostsPayload {
    status?: string;
    data?: {
        hosts?: Record<string, AdHostEntry>;
        streams?: Record<string, AdHostEntry>;
    };
    error?: {
        code?: string;
        message?: string;
    };
}

export function parseAllDebridHostsPayload(payload: AdHostsPayload): string[] {
    const out = new Set<string>();
    const collect = (group?: Record<string, AdHostEntry>) => {
        if (!group) return;
        for (const info of Object.values(group)) {
            if (info?.status === false) continue;
            const cands: string[] = [];
            if (typeof info?.domain === 'string') cands.push(info.domain);
            if (Array.isArray(info?.domains)) cands.push(...info.domains);
            for (const raw of cands) {
                const d = raw
                    .trim()
                    .toLowerCase()
                    .replace(/^www\./, '');
                if (!isValidDomain(d) || isReservedDomain(d)) continue;
                out.add(d);
            }
        }
    };
    collect(payload.data?.hosts);
    collect(payload.data?.streams);
    return Array.from(out).sort();
}

export async function fetchSupportedHosts(
    apiKeyArg?: string,
): Promise<{ success: boolean; domains: string[]; count: number; error?: string }> {
    const apiKey = apiKeyArg || getAllDebridApiKey();
    const endpoint = apiKey ? `${ALLDEBRID_API_BASE}/user/hosts?agent=mpv` : `${ALLDEBRID_API_BASE}/hosts?agent=mpv`;
    const headers: Record<string, string> = {
        'User-Agent': 'mpv-alldebrid-resolver/1.0',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    };
    try {
        const resp = await fetchWithTimeout(endpoint, { headers, timeoutMs: 15000 });
        if (!resp.ok) {
            return { success: false, domains: [], count: 0, error: `HTTP ${resp.status}: ${resp.statusText}` };
        }
        const json = schema.read(await schema.response(resp), adHosts);
        if (json.status !== 'success') {
            return {
                success: false,
                domains: [],
                count: 0,
                error: json.error?.message || 'AllDebrid hosts API returned error',
            };
        }
        const domains = parseAllDebridHostsPayload(json);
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

export function renderAllDebridHostsLua(domains: string[], generatedAtSec = Math.floor(Date.now() / 1000)): string {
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

export async function refreshAllDebridHostsCache(
    mpvDir: string,
    force = false,
): Promise<{ updated: boolean; count: number; error?: string }> {
    const modDir = join(mpvDir, 'script-modules');
    mkdirSync(modDir, { recursive: true });
    const cachePath = join(modDir, 'alldebrid_hosts_cache.lua');
    const { ALLDEBRID_HOSTS_TTL_HOURS } = process.env;
    const ttlHours = Number.parseFloat(ALLDEBRID_HOSTS_TTL_HOURS || '24') || 24;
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
    writeFileSync(cachePath, renderAllDebridHostsLua(res.domains), 'utf8');
    return { updated: true, count: res.count };
}

export const deadlineSec = 45;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    if (process.argv[2] === undefined) {
        console.log(JSON.stringify({ success: false, error: 'No link provided' }));
        process.exit(1);
    }
    const targetUrl = process.argv[2];
    console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(targetUrl), deadlineSec, 'AllDebridCom')));
}
