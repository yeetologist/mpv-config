/**
 * Optional Netscape cookies.txt and .env per-plugin credential loader.
 * Enables cookie/account-gated sites without storing secrets in the repo.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import './env.ts';
import type { CookieJar } from './http.ts';

export interface NetscapeCookie {
    domain: string;
    includeSubdomains: boolean;
    path: string;
    secure: boolean;
    expiry: number;
    name: string;
    value: string;
}

export interface PluginAuth {
    user?: string;
    pass?: string;
    token?: string;
    cookie?: string;
}

let cachedCookiesPath: string | null = null;
let cachedCookies: NetscapeCookie[] | null = null;

function defaultCookiesPath(): string {
    if (process.env.MPV_COOKIES_FILE) return process.env.MPV_COOKIES_FILE;
    return join(dirname(dirname(dirname(import.meta.path))), 'cookies.txt');
}

export function parseNetscapeCookies(text: string): NetscapeCookie[] {
    const out: NetscapeCookie[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        // Support #HttpOnly_ prefix used by browser exporters
        const cleaned = line.startsWith('#HttpOnly_') ? line.slice('#HttpOnly_'.length) : line;
        if (cleaned.startsWith('#')) continue;
        const parts = cleaned.split('\t');
        if (parts.length < 7) continue;
        const domain = parts[0].trim().toLowerCase();
        const includeSubdomains = parts[1].trim().toUpperCase() === 'TRUE';
        const path = parts[2].trim() || '/';
        const secure = parts[3].trim().toUpperCase() === 'TRUE';
        const expiry = Number.parseInt(parts[4].trim(), 10) || 0;
        const name = parts[5].trim();
        const value = parts.slice(6).join('\t').trim();
        if (!domain || !name) continue;
        out.push({ domain, includeSubdomains, path, secure, expiry, name, value });
    }
    return out;
}

function loadAllCookies(filePath?: string): NetscapeCookie[] {
    const target = filePath ?? defaultCookiesPath();
    if (cachedCookies && cachedCookiesPath === target) return cachedCookies;
    if (!existsSync(target)) {
        cachedCookiesPath = target;
        cachedCookies = [];
        return cachedCookies;
    }
    try {
        cachedCookies = parseNetscapeCookies(readFileSync(target, 'utf8'));
        cachedCookiesPath = target;
        return cachedCookies;
    } catch {
        return [];
    }
}

export function clearCookieCache(): void {
    cachedCookies = null;
    cachedCookiesPath = null;
}

export function domainMatchesCookie(host: string, cookieDomain: string): boolean {
    const cleanHost = host.toLowerCase().replace(/^www\./, '');
    const rawHost = host.toLowerCase();
    const cd = cookieDomain.toLowerCase();
    if (cd.startsWith('.')) {
        const bare = cd.slice(1);
        return rawHost === bare || rawHost.endsWith(cd) || cleanHost === bare;
    }
    return rawHost === cd || cleanHost === cd || rawHost.endsWith(`.${cd}`);
}

export function loadCookiesForHost(host: string, jar: CookieJar, filePath?: string): number {
    const cookies = loadAllCookies(filePath);
    const nowSec = Math.floor(Date.now() / 1000);
    let count = 0;
    for (const c of cookies) {
        if (c.expiry > 0 && c.expiry < nowSec) continue;
        if (!domainMatchesCookie(host, c.domain)) continue;
        jar.set(c.name, c.value);
        count++;
    }
    return count;
}

export function getPluginAuth(pluginId: string): PluginAuth {
    const key = pluginId.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
    const prefix = `JD_AUTH_${key}_`;
    const user = process.env[`${prefix}USER`]?.trim() || undefined;
    const pass = process.env[`${prefix}PASS`]?.trim() || undefined;
    const token = process.env[`${prefix}TOKEN`]?.trim() || undefined;
    const cookie = process.env[`${prefix}COOKIE`]?.trim() || undefined;
    return { user, pass, token, cookie };
}

export function applyPluginCookieHeader(cookieHeader: string | undefined, jar: CookieJar): number {
    if (!cookieHeader) return 0;
    let count = 0;
    for (const part of cookieHeader.split(';')) {
        const trimmed = part.trim();
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        jar.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
        count++;
    }
    return count;
}
