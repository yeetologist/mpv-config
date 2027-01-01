import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';

const API_USER_AGENT = 'Java/1.6.0_37';

export function extractHulkShareFid(rawUrl: string): string | null {
    const m = /(?:hulkshare\.com|hu\.lk|hulksharedecrypted\.com)\/(?:dl\/)?([a-z0-9]{12})(?:$|[?#])/i.exec(rawUrl);
    return m?.[1] ?? null;
}

export function buildHulkShareApiUrl(fid: string): string {
    const payload = {
        header: { clientRevision: 1.3, system: 'windows 7', userId: '' },
        function: 'file',
        parameters: { fileCode: [fid] },
    };
    return `https://www.hulkshare.com/api.php?q=${encodeURIComponent(JSON.stringify(payload))}`;
}

const DIRECT_URL_PATTERNS: RegExp[] = [
    /<div style="width: 300px; margin: 0 10px 15px; margin-top: 10px; float: left; text-align:justify;">\s*<div style="float: right; text-align:justify;">\s*<a href="(http:\/\/.*?)"/i,
    /This direct link will be available for your IP.*?href="(http.*?)"/i,
    /Download: <a href="(.*?)"/i,
    /"(https?:\/\/[0-9.]+\/d\/[a-z0-9]+\/[^"]*)"/i,
    /"(https?:\/\/[0-9w]+\.hulkshare\.com\/d\/[a-z0-9]+\/[^"]*)"/i,
    /"(https?:\/\/[a-z0-9]+\.hulkshare\.com\/hulkdl\/[a-z0-9]+\/[^"]*)"/i,
    /(\/dl\/[a-z0-9]{12}\/[^<>"]+\?d=1)"/i,
];

export function extractHulkShareDirectUrl(html: string, baseUrl: string): string | null {
    for (const re of DIRECT_URL_PATTERNS) {
        const m = re.exec(html);
        if (!m) continue;
        try {
            return new URL(required(m[1]), baseUrl).toString();
        } catch {}
    }
    return null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const fid = extractHulkShareFid(ctx.url);
    if (!fid) {
        return { success: false, error: 'HulkShareCom: file id not found in URL' };
    }
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const apiResp = await fetchWithTimeout(buildHulkShareApiUrl(fid), {
        jar: ctx.jar,
        redirect: 'manual',
        headers: {
            'User-Agent': API_USER_AGENT,
            Accept: 'text/html, image/gif, image/jpeg, *; q=.2, */*; q=.2',
        },
        timeoutMs: 15000,
    });
    const apiLoc = apiResp.headers.get('location');
    if (apiLoc && apiResp.status >= 300 && apiResp.status < 400) {
        return { success: true, url: new URL(apiLoc, ctx.url).toString(), referer: ctx.url };
    }

    const pageResp = await fetchWithTimeout(`https://www.hulkshare.com/${fid}`, {
        jar: ctx.jar,
        headers,
        timeoutMs: 15000,
    });
    if (pageResp.status === 404) {
        return { success: false, error: 'HulkShareCom: file not found (HTTP 404)' };
    }
    if (!pageResp.ok) {
        return { success: false, error: `HulkShareCom: HTTP ${pageResp.status}` };
    }

    const pageUrl = pageResp.url || ctx.url;
    const html = await pageResp.text();
    if (
        /hulkshare\.com\/404\.php|No such file|No such user exist|File not found|DMCA notice|>\s*This is a private file\./i.test(
            html,
        )
    ) {
        return { success: false, error: 'HulkShareCom: file offline' };
    }

    const direct = extractHulkShareDirectUrl(html, pageUrl);
    if (direct) {
        return { success: true, url: direct, referer: pageUrl };
    }
    if (/\/captchas\/|;background:#ccc;text-align/i.test(html)) {
        return { success: false, error: 'HulkShareCom: captcha required', captcha_required: true };
    }
    if (/You have reached the download-limit|You're using all download slots for IP/i.test(html)) {
        return { success: false, error: 'HulkShareCom: download limit / IP blocked' };
    }
    return { success: false, error: 'HulkShareCom: direct download link not found' };
}
