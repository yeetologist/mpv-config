import { gofileAccount, gofileContent } from '../../lib/resolver_schemas.ts';
import * as schema from '../../lib/schema.ts';
import '../../lib/env.ts';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ResolverResult, runWithDeadline } from '../../lib/deadline.ts';
import { fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

function sha256Hex(input: string): string {
    return createHash('sha256').update(input, 'utf8').digest('hex');
}

function getCandidatePasswords(url: string): string[] {
    const passwords: string[] = [];

    const m = /[#&]password=([^&#]+)/i.exec(url);
    if (m) {
        passwords.push(decodeURIComponent(required(m[1])));
    } else {
        try {
            const frag = new URL(url).hash.replace(/^#/, '');
            if (frag && !frag.startsWith('file=') && !frag.startsWith('mpv')) {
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
                    if (url.toLowerCase().includes(prefix.toLowerCase())) {
                        passwords.push(pw);
                    }
                } else {
                    passwords.push(line);
                }
            }
        } catch {}
    }

    return Array.from(new Set(passwords));
}

interface GofileChild {
    id?: string;
    type?: string;
    name?: string;
    link?: string;
    directLink?: string;
}

interface GofileContentResponse {
    status?: string;
    data?: {
        passwordStatus?: string;
        canAccess?: boolean;
        type?: string;
        name?: string;
        link?: string;
        directLink?: string;
        children?: Record<string, GofileChild>;
    };
}

export async function resolveUrl(urlOrCid: string): Promise<ResolverResult> {
    let targetFileId: string | null = null;
    let passwords: string[] = [];
    let contentId = urlOrCid;

    if (urlOrCid.startsWith('http')) {
        const mCid = /gofile\.io\/(?:#download#|\?c=|d\/)([A-Za-z0-9\-_]+)/.exec(urlOrCid);
        contentId = mCid ? required(mCid[1]) : urlOrCid.replace(/\/+$/, '').split('/').pop() || urlOrCid;
        const mFile = /[#&]file=([a-fA-F0-9-]+)/.exec(urlOrCid);
        if (mFile) targetFileId = required(mFile[1]);
        passwords = getCandidatePasswords(urlOrCid);
    }

    const ua = 'JDownloader<->Gofile';
    try {
        const r1 = await fetchWithTimeout('https://api.gofile.io/accounts', {
            method: 'POST',
            body: '{}',
            headers: {
                'User-Agent': ua,
                'Content-Type': 'application/json',
                Origin: 'https://gofile.io',
                Referer: 'https://gofile.io',
            },
            timeoutMs: 10000,
        });
        const accData = schema.read(await schema.response(r1), gofileAccount);
        const token = accData.data?.token;
        if (!token) return { success: false, error: 'Failed to obtain Gofile guest token' };

        const timeBlock = Math.floor(Date.now() / 1000 / 14400);
        const wt = sha256Hex(`${ua}::::${token}::${timeBlock}::9844d94d963d30`);

        const candidates: (string | null)[] = passwords.length > 0 ? passwords : [null];
        let res: GofileContentResponse | null = null;

        for (const pw of candidates) {
            let query = `contentId=${encodeURIComponent(contentId)}`;
            if (pw) {
                query += `&password=${sha256Hex(pw)}`;
            }
            const r2 = await fetchWithTimeout(`https://api.gofile.io/contents/${contentId}?${query}`, {
                headers: {
                    'User-Agent': ua,
                    Authorization: `Bearer ${token}`,
                    'X-Website-Token': wt,
                    Cookie: `accountToken=${token}`,
                    Origin: 'https://gofile.io',
                    Referer: 'https://gofile.io',
                },
                timeoutMs: 10000,
            });
            res = schema.read(await schema.response(r2), gofileContent);
            if (res.status === 'ok') break;
            const pwStatus = String(res.data?.passwordStatus ?? '').toLowerCase();
            if (!pwStatus.includes('password')) break;
        }

        if (res?.status !== 'ok') {
            const status = String(res?.status ?? '');
            const pwStatus = String(res?.data?.passwordStatus ?? '').toLowerCase();
            if (pwStatus.includes('password') || status.toLowerCase().includes('password')) {
                return {
                    success: false,
                    password_required: true,
                    error: 'Password required for this Gofile. Append #password=... or add to mpv/passwords.txt',
                };
            }
            if (status === 'error-notPremium') {
                return { success: false, error: 'Gofile: premium account required for this link' };
            }
            return { success: false, error: `Gofile API status: ${status || 'Unknown'}` };
        }

        const item = res.data ?? {};
        if (item.canAccess === false) {
            return {
                success: false,
                error: 'Gofile: private link - requires an account that owns or was granted access',
            };
        }

        if (item.type === 'folder' && item.children) {
            for (const [cid, child] of Object.entries(item.children)) {
                if (child.type === 'file') {
                    if (targetFileId && cid !== targetFileId && child.id !== targetFileId) continue;
                    const dlUrl = child.link || child.directLink;
                    if (dlUrl) {
                        return { success: true, url: dlUrl, token, name: child.name };
                    }
                }
            }
        }

        const dlUrl = item.link || item.directLink;
        if (dlUrl) {
            return { success: true, url: dlUrl, token, name: item.name };
        }
        return { success: false, error: 'No downloadable file found in Gofile response' };
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export const deadlineSec = 30;
export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveUrl(ctx.url.trim());
}

if (import.meta.main) {
    const cid = process.argv[2] || 'QGUaoZeo';
    console.log(JSON.stringify(await runWithDeadline(() => resolveUrl(cid), deadlineSec, 'GofileIo')));
}
