import { createHash, randomUUID } from 'node:crypto';
import { compact } from '../../lib/compact.ts';
import type { CookieJar } from '../../lib/http.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

const pikpakSchema = schema.object({
    file_info: schema.optional(schema.unknown),
    captcha_token: schema.optional(schema.unknown),
    expires_in: schema.optional(schema.unknown),
    error: schema.optional(schema.unknown),
    error_description: schema.optional(schema.unknown),
    share_status: schema.optional(schema.unknown),
    share_status_text: schema.optional(schema.unknown),
    pass_code_token: schema.optional(schema.unknown),
});

interface PikpakResponse {
    file_info?: unknown;
    captcha_token?: unknown;
    expires_in?: unknown;
    error?: unknown;
    error_description?: unknown;
    share_status?: unknown;
    share_status_text?: unknown;
    pass_code_token?: unknown;
}

const API_DRIVE_BASE = 'https://api-drive.mypikpak.com';
const API_USER_BASE = 'https://user.mypikpak.com';
const API_CLIENT_ID = 'YUMx5nI8ZU8Ap8pm';
const API_CAPTCHA_ACTION = 'POST:/config/v1/basic';
const URL_WEBCLIENT_PAGE = 'https://mypikpak.com/s/jdownloader';
const PATH_WEBCLIENT_SCRIPTS = '/s/pikcloud/';
const URL_WEBCLIENT_SCRIPTS = `https://mypikpak.com${PATH_WEBCLIENT_SCRIPTS}`;

interface PikpakMedia {
    is_origin?: boolean;
    link?: { url?: string };
}

export interface PikpakFileInfo {
    name?: string;
    size?: string;
    web_content_link?: string;
    medias?: PikpakMedia[];
}

let deviceId: string | null = null;
let captchaToken: string | null = null;
let captchaTokenExpires = 0;
let signSalts: string[] | null = null;
let signClientVersion: string | null = null;
let signPackageName: string | null = null;
let signLoadedAt = 0;

export function parsePikpakFileUrl(rawUrl: string): { shareId: string; fileId: string } | null {
    try {
        const url = new URL(rawUrl);
        const m = /\/s\/([A-Za-z0-9_-]+)\?fileid=([A-Za-z0-9_-]+)/.exec(`${url.pathname}${url.search}`);
        return m ? { shareId: required(m[1]), fileId: required(m[2]) } : null;
    } catch {
        return null;
    }
}

export function pickPikpakMediaLink(fileinfo: PikpakFileInfo): string | null {
    if (fileinfo.web_content_link) return fileinfo.web_content_link;
    for (const media of fileinfo.medias ?? []) {
        if (media.is_origin) return media.link?.url ?? null;
    }
    return null;
}

export function buildPikpakCaptchaSign(input: {
    clientVersion: string;
    packageName: string;
    deviceId: string;
    timestamp: string;
    salts: string[];
}): string {
    let sign = `${API_CLIENT_ID}${input.clientVersion}${input.packageName}${input.deviceId}${input.timestamp}`;
    for (const salt of input.salts) {
        sign = createHash('md5').update(`${sign}${salt}`, 'utf8').digest('hex');
    }
    return `1.${sign}`;
}

async function fetchJs(url: string): Promise<string | null> {
    const resp = await fetchWithTimeout(url, {
        headers: { 'User-Agent': DEFAULT_USER_AGENT },
        timeoutMs: 15000,
    });
    return resp.ok ? await resp.text() : null;
}

async function loadSignConfig(force: boolean): Promise<void> {
    const hasConfig = signSalts !== null;
    if (hasConfig && !force && Date.now() - signLoadedAt < 3_600_000) return;
    try {
        const page = await fetchJs(URL_WEBCLIENT_PAGE);
        if (page === null) throw new Error('web client page unavailable');

        const scripts = [...page.matchAll(/\/s\/pikcloud\/([A-Za-z0-9_.-]+\.js)/g)].map((m) => required(m[1]));
        let configScript: string | null = null;
        const checked = new Set<string>();
        for (const script of scripts) {
            if (!checked.add(script)) continue;
            const js = await fetchJs(URL_WEBCLIENT_SCRIPTS + script);
            if (js === null) continue;
            configScript = /\{xBase:\w+\}\s*=\s*await import\(`\.\/([A-Za-z0-9_.-]+\.js)`\)/.exec(js)?.[1] ?? null;
            if (configScript) break;
        }
        if (!configScript) throw new Error('web client config script not found');

        const cfg = await fetchJs(URL_WEBCLIENT_SCRIPTS + configScript);
        if (cfg === null) throw new Error('web client config unavailable');
        const algorithms = /algorithms:\[(.*?)\]/.exec(cfg)?.[1] ?? null;
        const clientVersion = /clientVersion:`([^`]*)`/.exec(cfg)?.[1] ?? null;
        const packageName = /packageName:`([^`]*)`/.exec(cfg)?.[1] ?? null;
        if (algorithms === null || clientVersion === null || packageName === null) {
            throw new Error('captcha sign parameters not found');
        }
        if (/alg:`(?!md5`)/.test(algorithms)) throw new Error('unsupported captcha sign algorithm');
        const salts = [...algorithms.matchAll(/salt:`([^`]*)`/g)].map((m) => required(m[1]));
        if (salts.length === 0) throw new Error('captcha sign salts not found');

        signSalts = salts;
        signClientVersion = clientVersion;
        signPackageName = packageName;
        signLoadedAt = Date.now();
    } catch (err) {
        if (!hasConfig) throw err;
    }
}

async function getCaptchaToken(jar: CookieJar, forceRefresh: boolean): Promise<string> {
    if (!deviceId) deviceId = randomUUID().replace(/-/g, '');
    if (!forceRefresh && captchaToken !== null && Date.now() < captchaTokenExpires) return captchaToken;

    await loadSignConfig(forceRefresh);
    if (signSalts === null || signClientVersion === null || signPackageName === null || deviceId === null) {
        throw new Error('captcha sign config missing');
    }

    const timestamp = String(Date.now());
    const sign = buildPikpakCaptchaSign({
        clientVersion: signClientVersion,
        packageName: signPackageName,
        deviceId,
        timestamp,
        salts: signSalts,
    });
    const body = {
        client_id: API_CLIENT_ID,
        action: API_CAPTCHA_ACTION,
        device_id: deviceId,
        meta: {
            captcha_sign: sign,
            client_version: signClientVersion,
            package_name: signPackageName,
            user_id: '',
            timestamp,
        },
    };
    const resp = await fetchWithTimeout(`${API_USER_BASE}/v1/shield/captcha/init`, {
        method: 'POST',
        jar,
        headers: {
            'x-client-id': API_CLIENT_ID,
            'x-client-version': '1.0.0',
            'x-device-id': deviceId,
            'x-device-model': 'chrome%2F157.0.0.0',
            'x-device-name': 'PC-Chrome',
            'x-device-sign': `wdi10.${deviceId}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
            'x-net-work-type': 'NONE',
            'x-os-version': 'Win32',
            'x-platform-version': '1',
            'x-protocol-version': '301',
            'x-provider-name': 'NONE',
            'x-sdk-version': '8.1.4',
            'Content-Type': 'application/json',
            Origin: 'https://mypikpak.com',
            Referer: 'https://mypikpak.com/',
            Accept: 'application/json',
        },
        body: JSON.stringify(body),
        timeoutMs: 15000,
    });
    let json: PikpakResponse;
    try {
        json = schema.read(schema.parse(await resp.text()), pikpakSchema);
    } catch {
        throw new Error(`captcha init returned invalid JSON (HTTP ${resp.status})`);
    }
    const token = typeof json.captcha_token === 'string' ? json.captcha_token : null;
    if (!token) throw new Error('captcha token not returned');
    const expiresIn = Number(json.expires_in);
    captchaToken = token;
    captchaTokenExpires = Date.now() + (Number.isFinite(expiresIn) ? Math.max(0, expiresIn - 30) : 300) * 1000;
    return token;
}

async function apiGet(jar: CookieJar, path: string, query: URLSearchParams): Promise<PikpakResponse> {
    let refreshed = false;
    for (;;) {
        const token = await getCaptchaToken(jar, refreshed);
        const resp = await fetchWithTimeout(`${API_DRIVE_BASE}${path}?${query.toString()}`, {
            jar,
            headers: {
                'x-captcha-token': token,
                'x-client-id': API_CLIENT_ID,
                'x-device-id': deviceId ?? '',
                'x-user-id': '',
                'x-global-file-token': '',
                'Content-Type': 'application/json',
                Origin: 'https://mypikpak.com',
                Referer: 'https://mypikpak.com/',
                Accept: 'application/json',
            },
            timeoutMs: 15000,
        });
        let json: PikpakResponse;
        try {
            json = schema.read(schema.parse(await resp.text()), pikpakSchema);
        } catch {
            throw new Error(`API ${path} returned invalid JSON (HTTP ${resp.status})`);
        }
        const error = typeof json.error === 'string' ? json.error : null;
        if (!error) return json;
        if (error === 'captcha_invalid' && !refreshed) {
            refreshed = true;
            continue;
        }
        const description = typeof json.error_description === 'string' ? json.error_description : error;
        throw new Error(description);
    }
}

function checkShareStatus(response: PikpakResponse): {
    ok: boolean;
    passwordRequired?: boolean;
    error?: string;
} {
    const status = typeof response.share_status === 'string' ? response.share_status : null;
    if (status === null || status === 'OK') return { ok: true };
    if (status === 'PASS_CODE_EMPTY' || status === 'PASS_CODE_ERROR') {
        return { ok: false, passwordRequired: true, error: 'wrong or missing share password' };
    }
    const text = typeof response.share_status_text === 'string' ? response.share_status_text : status;
    return { ok: false, error: text };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const parsed = parsePikpakFileUrl(ctx.url);
    if (!parsed) {
        return { success: false, error: 'MyPikpakCom: file id not found in URL' };
    }
    try {
        const share = await apiGet(
            ctx.jar,
            '/drive/v1/share',
            new URLSearchParams({ limit: '1', share_id: parsed.shareId }),
        );
        const shareStatus = checkShareStatus(share);
        if (!shareStatus.ok) {
            return compact({
                success: false,
                error: `MyPikpakCom: ${shareStatus.error}`,
                password_required: shareStatus.passwordRequired,
            });
        }

        const query = new URLSearchParams({ share_id: parsed.shareId, file_id: parsed.fileId });
        const passCodeToken = typeof share.pass_code_token === 'string' ? share.pass_code_token : null;
        if (passCodeToken) query.set('pass_code_token', passCodeToken);
        const info = await apiGet(ctx.jar, '/drive/v1/share/file_info', query);
        const infoStatus = checkShareStatus(info);
        if (!infoStatus.ok) {
            return compact({
                success: false,
                error: `MyPikpakCom: ${infoStatus.error}`,
                password_required: infoStatus.passwordRequired,
            });
        }

        const fileinfo = schema.read(
            info.file_info ?? {},
            schema.object({
                name: schema.optional(schema.text),
                size: schema.optional(schema.text),
                web_content_link: schema.optional(schema.text),
                medias: schema.optional(
                    schema.array(
                        schema.object({
                            is_origin: schema.optional(schema.boolean),
                            link: schema.optional(schema.object({ url: schema.optional(schema.text) })),
                        }),
                    ),
                ),
            }),
        );
        const url = pickPikpakMediaLink(fileinfo);
        if (!url) {
            return { success: false, error: 'MyPikpakCom: no direct media link available' };
        }
        return compact({
            success: true,
            url,
            name: fileinfo.name,
            referer: 'https://mypikpak.com/',
            headers: { Referer: 'https://mypikpak.com/' },
        });
    } catch (err) {
        return { success: false, error: `MyPikpakCom: ${err instanceof Error ? err.message : String(err)}` };
    }
}
