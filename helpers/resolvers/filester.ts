/**
 * Filester.me / Filester.gg single-file resolver.
 * Mirrors JDownloader's FilesterMe.java & FilesterMeFolder.java.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

const PASSWORD_FORM_RE = /<form[^>]*>(?:(?!<\/form>)[\s\S])*?>\s*(?:Access\s*Folder|Folder\s*password)\s*</i;

function getCandidatePasswords(url: string): string[] {
    const passwords: string[] = [];

    const m = /[#&]password=([^&#]+)/i.exec(url);
    if (m) {
        passwords.push(decodeURIComponent(m[1]));
    } else {
        try {
            const frag = new URL(url).hash.replace(/^#/, '');
            if (frag && !frag.startsWith('fileId=') && !frag.startsWith('mpv')) {
                passwords.push(decodeURIComponent(frag));
            }
        } catch {
            // ignore
        }
    }

    const pwFile = join(process.env.APPDATA || '', 'mpv', 'passwords.txt');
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
        } catch {
            // ignore
        }
    }

    return Array.from(new Set(passwords));
}

function hasPasswordForm(html: string): boolean {
    return html.includes('password-form') || html.includes('Password Required') || PASSWORD_FORM_RE.test(html);
}

async function unlockFilesterPassword(
    jar: CookieJar,
    host: string,
    pageUrl: string,
    html: string,
    passwords: string[],
): Promise<boolean> {
    const nonceM = /name=["']nonce["']\s+value=["']([^"']+)["']/.exec(html);
    const actionM = /action=["']([^"']+)["']/.exec(html);
    if (!nonceM || !actionM) return false;

    const nonce = nonceM[1];
    const actionUrl = new URL(actionM[1], pageUrl).toString();

    for (const pw of passwords) {
        const timestamp = Date.now();
        const encodedPw = Buffer.from(`${pw}|${timestamp}|${nonce}`, 'utf8').toString('base64');
        const body = new URLSearchParams({ nonce, password: encodedPw }).toString();

        try {
            const resp = await fetchWithTimeout(actionUrl, {
                method: 'POST',
                body,
                jar,
                headers: {
                    'User-Agent': DEFAULT_USER_AGENT,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Referer: pageUrl,
                    Origin: `https://${host}`,
                },
                timeoutMs: 10000,
            });
            const respHtml = await resp.text();
            if (!hasPasswordForm(respHtml)) return true;
        } catch {
            // Try next password
        }
    }
    return false;
}

interface FilesterApiResponse {
    success?: boolean;
    server?: string;
    file?: string;
    token?: string;
    name?: string;
    error?: string;
    message?: string;
}

export async function resolve(urlOrSlug: string, hostArg?: string): Promise<ResolverResult> {
    const rawUrl = urlOrSlug;
    let host = hostArg || 'filester.me';
    let slug = urlOrSlug;

    if (urlOrSlug.startsWith('http')) {
        const parsed = new URL(urlOrSlug);
        host = parsed.host;
        slug = parsed.pathname.replace(/\/+$/, '').split('/').pop() || urlOrSlug;
    }

    const jar = new CookieJar();
    const pageUrl = `https://${host}/d/${slug}`;
    const passwords = getCandidatePasswords(rawUrl);

    // 1. Fetch landing page to check for password protection
    let landingError: string | null = null;
    try {
        const pResp = await fetchWithTimeout(pageUrl, { jar, timeoutMs: 10000 });
        const landingHtml = await pResp.text();

        if (hasPasswordForm(landingHtml)) {
            if (passwords.length === 0) {
                return {
                    success: false,
                    password_required: true,
                    error: 'Password required. Append #password=yourpassword to URL or add to mpv/passwords.txt',
                };
            }
            const unlocked = await unlockFilesterPassword(jar, host, pageUrl, landingHtml, passwords);
            if (!unlocked) {
                return { success: false, password_required: true, error: 'Incorrect password entered' };
            }
        }
    } catch (err) {
        landingError = err instanceof Error ? err.message : String(err);
    }

    // 2. Build public v2 download API request (FilesterMe.java lines 178-194)
    const apiUrl = `https://${host}/v2/api/public/download`;
    try {
        const resp = await fetchWithTimeout(apiUrl, {
            method: 'POST',
            body: JSON.stringify({ file_slug: slug }),
            jar,
            headers: {
                'User-Agent': DEFAULT_USER_AGENT,
                'Content-Type': 'application/json',
                Referer: pageUrl,
                Origin: `https://${host}`,
            },
            timeoutMs: 10000,
        });

        if (resp.status === 429) return { success: false, error: 'HTTP 429 Too Many Requests' };
        if (resp.status === 403) {
            return { success: false, password_required: true, error: 'Password required or forbidden (HTTP 403)' };
        }
        if (!resp.ok) return { success: false, error: `HTTP Error ${resp.status}: ${resp.statusText}` };

        const data = (await resp.json()) as FilesterApiResponse;
        if (data.success) {
            const name = data.name || slug;
            const encodedName = encodeURIComponent(String(name));
            const dlUrl = `${data.server}/v2/${data.file}?token=${data.token}&download=true&n=${encodedName}`;
            return {
                success: true,
                url: dlUrl,
                name,
                file: data.file,
                server: data.server,
            };
        }
        return { success: false, error: `${data.error || 'Error'}: ${data.message || 'Unknown error'}` };
    } catch (err) {
        const detail = landingError ? ` (landing page: ${landingError})` : '';
        return {
            success: false,
            error: `Request failed: ${err instanceof Error ? err.message : String(err)}${detail}`,
        };
    }
}

export async function cli(target: string, host?: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target, host), 30, 'Filester resolver');
}

if (import.meta.main) {
    const target = process.argv[2] || 'https://filester.gg/d/Ei9mUk3';
    const host = process.argv[3];
    console.log(JSON.stringify(await cli(target, host)));
}
