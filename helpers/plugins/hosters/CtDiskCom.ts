/**
 * CtDiskCom resolver (15 domains: ctfile.com, ctdisk.com, 400gb.com, pipipan.com, etc.).
 * Port of JDownloader's hoster/CtDiskCom.java:
 * 1. GET https://webapi.ctfile.com/getfile.php?path=f&f=<fid>&passcode=<pass>
 * 2. GET https://webapi.ctfile.com/get_file_url.php?uid=<userid>&fid=<file_id>&file_chk=<file_chk>
 */
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

export function extractCtFileId(rawUrl: string): { fid: string; passcode: string } | null {
    const m = /\/(?:f|fs|file)\/([0-9]+-[0-9]+|[A-Za-z0-9_-]+)/i.exec(rawUrl);
    if (!m) return null;
    const passM = /[?&]p=([^&#]+)/.exec(rawUrl) ?? /#password=([^&#]+)/i.exec(rawUrl);
    return { fid: m[1], passcode: passM ? decodeURIComponent(passM[1]) : '' };
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const info = extractCtFileId(ctx.url);
    if (!info) {
        return { success: false, error: 'CtDiskCom: unsupported URL format' };
    }

    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Origin: 'https://url00.ctfile.com',
        Referer: ctx.url,
    };

    const metaUrl = `https://webapi.ctfile.com/getfile.php?path=f&f=${encodeURIComponent(info.fid)}&passcode=${encodeURIComponent(info.passcode)}&token=0&r=${Math.random()}`;
    const metaResp = await fetchWithTimeout(metaUrl, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!metaResp.ok) {
        return { success: false, error: `CtDiskCom: getfile API HTTP ${metaResp.status}` };
    }

    const meta = (await metaResp.json()) as {
        code?: number;
        file?: { userid?: number; file_id?: number; file_name?: string; file_chk?: string; message?: string };
    };
    if (meta.code === 401) {
        return { success: false, error: 'CtDiskCom: file is password protected', password_required: true };
    }
    if (meta.code !== 200 || !meta.file?.userid || !meta.file?.file_id || !meta.file?.file_chk) {
        return { success: false, error: `CtDiskCom: ${meta.file?.message || `API code ${meta.code ?? 'unknown'}`}` };
    }

    const dlApi = `https://webapi.ctfile.com/get_file_url.php?uid=${meta.file.userid}&fid=${meta.file.file_id}&file_chk=${encodeURIComponent(meta.file.file_chk)}&app=0&acheck=2&rd=${Math.random()}`;
    const dlResp = await fetchWithTimeout(dlApi, { jar: ctx.jar, headers, timeoutMs: 15000 });
    if (!dlResp.ok) {
        return { success: false, error: `CtDiskCom: get_file_url API HTTP ${dlResp.status}` };
    }

    const dlJson = (await dlResp.json()) as { code?: number; downurl?: string; message?: string };
    if (dlJson.code === 200 && dlJson.downurl) {
        return {
            success: true,
            url: dlJson.downurl,
            name: meta.file.file_name,
            referer: ctx.url,
        };
    }

    return { success: false, error: `CtDiskCom: ${dlJson.message || 'no download URL returned'}` };
}
