/**
 * Cyberfile.me / Cyberfile.su single-file resolver + local serializing proxy bootstrap.
 * Mirrors JDownloader's YetiShareCore & CyberfileSu.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    loadOrCreateProxyToken,
    PROXY_HOST,
    PROXY_PORT,
    PROXY_TOKEN_PARAM,
    runCyberfileProxyDaemon,
} from '../lib/cyberfile_proxy.ts';
import { type ResolverResult, runWithDeadline } from '../lib/deadline.ts';
import { unescapeHtml } from '../lib/html.ts';
import { CookieJar, DEFAULT_USER_AGENT, fetchWithTimeout } from '../lib/http.ts';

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
                    if (url.toLowerCase().includes(prefix.toLowerCase())) passwords.push(pw);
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

async function proxyReady(pingUrl: string, attempts: number, delayMs: number): Promise<boolean> {
    for (let i = 0; i < attempts; i++) {
        try {
            const resp = await fetch(pingUrl, { signal: AbortSignal.timeout(300) });
            if (resp.ok && (await resp.text()) === 'pong') return true;
        } catch {
            // retry
        }
        if (delayMs > 0) await Bun.sleep(delayMs);
    }
    return false;
}

async function proxyCanReachUpstream(token: string): Promise<boolean> {
    const probe = `http://${PROXY_HOST}:${PROXY_PORT}/stream?url=${encodeURIComponent('https://cyberfile.me/')}&${PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;
    try {
        const resp = await fetch(probe, {
            headers: { Range: 'bytes=0-0' },
            signal: AbortSignal.timeout(4000),
        });
        await resp.body?.cancel().catch(() => {});
        return resp.status < 500;
    } catch {
        return false;
    }
}

function killPortOwner(): void {
    if (process.platform !== 'win32') return;
    try {
        const out = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', timeout: 10000 }).stdout || '';
        for (const line of out.split(/\r?\n/)) {
            const parts = line.trim().split(/\s+/);
            if (
                parts.length >= 5 &&
                parts[0].toUpperCase() === 'TCP' &&
                parts[1].endsWith(`:${PROXY_PORT}`) &&
                parts[3].toUpperCase() === 'LISTENING'
            ) {
                spawnSync('taskkill', ['/PID', parts[4], '/F'], { timeout: 10000 });
            }
        }
    } catch {
        // ignore
    }
}

async function ensureProxyDaemon(): Promise<boolean> {
    const token = loadOrCreateProxyToken();
    const pingUrl = `http://${PROXY_HOST}:${PROXY_PORT}/ping?${PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;
    if (await proxyReady(pingUrl, 1, 0)) {
        if (await proxyCanReachUpstream(token)) return true;
        killPortOwner();
        await Bun.sleep(300);
    }

    const child = spawn(process.execPath, [import.meta.path, '--proxy-daemon'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
    });
    child.unref();

    if ((await proxyReady(pingUrl, 40, 50)) && (await proxyCanReachUpstream(token))) {
        return true;
    }

    killPortOwner();
    return false;
}

function extractStreamUrl(h: string): string | null {
    for (const pat of [
        /<source[^>]+src=['"]((?:https?:)?\/\/[^'"]+?download_token=[A-Za-z0-9]+[^'"]*?)['"]/,
        /openUrl\(\s*['"]((?:https?:)?\/\/[^'"]+?download_token=[A-Za-z0-9]+[^'"]*?)['"]/,
        /['"]((?:https?:)?\/\/[^'"]+?download_token=[A-Za-z0-9]+[^'"]*?)['"]/,
    ]) {
        const m = pat.exec(h);
        if (m) {
            let su = unescapeHtml(m[1].replace(/\\\//g, '/'));
            if (su.startsWith('//')) su = `https:${su}`;
            return su;
        }
    }
    return null;
}

export async function resolve(url: string): Promise<ResolverResult> {
    const mDom = /^https?:\/\/(?:www\.)?(cyberfile\.(?:me|su))\//i.exec(url);
    if (!mDom) return { success: false, error: 'Invalid Cyberfile URL' };
    const domain = mDom[1].toLowerCase();

    const jar = new CookieJar();
    const fidM = /[#&]fileId=(\d+)/.exec(url);
    let fileId = fidM ? fidM[1] : null;
    const passM = /[#&]password=([^&#]+)/.exec(url);
    const filePassword = passM ? decodeURIComponent(passM[1]) : null;
    const cleanUrl = url.split('#')[0];

    if (!fileId) {
        for (let attempt = 0; attempt < 4; attempt++) {
            try {
                const resp = await fetchWithTimeout(cleanUrl, { jar, timeoutMs: 15000 });
                if (resp.status === 429 && attempt < 3) {
                    await Bun.sleep(600 * (attempt + 1));
                    continue;
                }
                if (!resp.ok) {
                    return { success: false, error: `Failed to fetch Cyberfile page: HTTP ${resp.status}` };
                }
                const pageHtml = await resp.text();
                const mFid = /showFileInformation\((\d+)\)/.exec(pageHtml);
                if (mFid) fileId = mFid[1];
                break;
            } catch (err) {
                return {
                    success: false,
                    error: `Failed to fetch Cyberfile page: ${err instanceof Error ? err.message : String(err)}`,
                };
            }
        }
    }

    if (!fileId) return { success: false, error: 'Could not extract internal Cyberfile fileId' };

    const postParams = new URLSearchParams({ u: fileId });
    if (filePassword) postParams.set('filePassword', filePassword);
    else postParams.set('p', 'true');

    let data: { html?: string; page_title?: string } | null = null;
    let lastErr: string | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            const resp2 = await fetchWithTimeout(`https://${domain}/account/ajax/file_details`, {
                method: 'POST',
                body: postParams.toString(),
                jar,
                headers: {
                    'User-Agent': DEFAULT_USER_AGENT,
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    Referer: cleanUrl,
                },
                timeoutMs: 15000,
            });
            if (resp2.status === 429 && attempt < 4) {
                lastErr = 'HTTP 429';
                await Bun.sleep(500 * (attempt + 1));
                continue;
            }
            if (!resp2.ok) {
                lastErr = `HTTP ${resp2.status}`;
                break;
            }
            data = (await resp2.json()) as { html?: string; page_title?: string };
            break;
        } catch (err) {
            lastErr = err instanceof Error ? err.message : String(err);
            break;
        }
    }

    if (!data || typeof data !== 'object') {
        return { success: false, error: `Failed to query file_details: ${lastErr}` };
    }

    let detailHtml = data.html || '';
    if (!detailHtml) return { success: false, error: 'Empty HTML in file_details response' };

    let streamUrl = extractStreamUrl(detailHtml);

    if (!streamUrl) {
        for (const pw of getCandidatePasswords(url)) {
            for (const pKey of ['filePassword', 'folderPassword']) {
                try {
                    const rResp = await fetchWithTimeout(`https://${domain}/account/ajax/file_details`, {
                        method: 'POST',
                        body: new URLSearchParams({ u: fileId, [pKey]: pw }).toString(),
                        jar,
                        headers: {
                            'User-Agent': DEFAULT_USER_AGENT,
                            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                            'X-Requested-With': 'XMLHttpRequest',
                            Referer: cleanUrl,
                        },
                        timeoutMs: 15000,
                    });
                    const rJson = (await rResp.json()) as { html?: string; page_title?: string };
                    const rHtml = rJson.html || '';
                    const su = extractStreamUrl(rHtml);
                    if (su) {
                        streamUrl = su;
                        data = rJson;
                        detailHtml = rHtml;
                        break;
                    }
                } catch {
                    // ignore
                }
            }
            if (streamUrl) break;
        }
    }

    if (!streamUrl) {
        if (detailHtml.toLowerCase().includes('password')) {
            return {
                success: false,
                password_required: true,
                error: 'Password required for this file. Append #password=... or add to mpv/passwords.txt',
            };
        }
        return { success: false, error: 'Could not locate download_token stream URL' };
    }

    // Probe storage node to verify file payload exists
    try {
        const probeResp = await fetchWithTimeout(streamUrl, {
            headers: {
                'User-Agent': DEFAULT_USER_AGENT,
                Referer: cleanUrl,
                Range: 'bytes=0-0',
            },
            timeoutMs: 6000,
        });
        await probeResp.body?.cancel().catch(() => {});
        if (probeResp.status === 404) {
            return {
                success: false,
                error: 'File payload is missing on storage node (HTTP 404: File cannot be located)',
            };
        }
        if (probeResp.status === 410) {
            return { success: false, error: 'File has expired or been removed from storage node' };
        }
        const ct = (probeResp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) {
            return {
                success: false,
                error: 'File payload is missing on storage node (HTTP 404: File cannot be located)',
            };
        }
    } catch {
        // Ignore network glitches/timeouts and proceed
    }

    let filename = (data.page_title || '').trim();
    if (!filename) {
        const pathPart = streamUrl.split('?')[0].replace(/\/+$/, '').split('/').pop() || fileId;
        try {
            filename = decodeURIComponent(pathPart).replaceAll('_', ' ');
        } catch {
            filename = pathPart.replaceAll('_', ' ');
        }
    } else {
        filename = unescapeHtml(filename);
    }

    let finalPlayUrl = streamUrl;
    if (await ensureProxyDaemon()) {
        const token = loadOrCreateProxyToken();
        finalPlayUrl = `http://${PROXY_HOST}:${PROXY_PORT}/stream?url=${encodeURIComponent(streamUrl)}&${PROXY_TOKEN_PARAM}=${encodeURIComponent(token)}`;
    }

    return {
        success: true,
        url: finalPlayUrl,
        raw_url: streamUrl,
        filename,
        file_id: fileId,
    };
}

export async function cli(target: string): Promise<ResolverResult> {
    return runWithDeadline(() => resolve(target.trim()), 90, 'Cyberfile resolver');
}

export { runCyberfileProxyDaemon };

if (import.meta.main) {
    if (process.argv[2] === '--proxy-daemon') {
        runCyberfileProxyDaemon();
    } else if (process.argv.length < 3) {
        console.log(JSON.stringify({ success: false, error: 'No URL provided' }));
        process.exit(1);
    } else {
        console.log(JSON.stringify(await cli(process.argv[2])));
    }
}
