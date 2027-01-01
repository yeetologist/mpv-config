import { compact } from '../../lib/compact.ts';
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { required } from '../../lib/required.ts';
import * as schema from '../../lib/schema.ts';

export function extractCtFileId(rawUrl: string): { fid: string; passcode: string } | null {
    const m = /\/(?:f|fs|file)\/([0-9]+-[0-9]+|[A-Za-z0-9_-]+)/i.exec(rawUrl);
    if (!m) return null;
    const passM = /[?&]p=([^&#]+)/.exec(rawUrl) ?? /#password=([^&#]+)/i.exec(rawUrl);
    return { fid: required(m[1]), passcode: passM ? decodeURIComponent(required(passM[1])) : '' };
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

    const meta = schema.read(
        await schema.response(metaResp),
        schema.object({
            code: schema.optional(schema.number),
            file: schema.optional(
                schema.object({
                    userid: schema.optional(schema.number),
                    file_id: schema.optional(schema.number),
                    file_name: schema.optional(schema.text),
                    file_chk: schema.optional(schema.text),
                    message: schema.optional(schema.text),
                }),
            ),
        }),
    );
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

    const dlJson = schema.read(
        await schema.response(dlResp),
        schema.object({
            code: schema.optional(schema.number),
            downurl: schema.optional(schema.text),
            message: schema.optional(schema.text),
        }),
    );
    if (dlJson.code === 200 && dlJson.downurl) {
        return compact({
            success: true,
            url: dlJson.downurl,
            name: meta.file.file_name,
            referer: ctx.url,
        });
    }

    return { success: false, error: `CtDiskCom: ${dlJson.message || 'no download URL returned'}` };
}
