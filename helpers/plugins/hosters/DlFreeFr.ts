/**
 * DlFreeFr resolver (dl.free.fr).
 * Port of JDownloader's hoster/DlFreeFr.java:
 * 1. GET link - if server answers with a file (Content-Disposition) the URL is already playable.
 * 2. Otherwise the "inDirect" HTML page carries a hidden input `file`; POST it to /getfile.pl and take the 302 target.
 */
// JD-SYNC: hoster/DlFreeFr.java:198-219 (inDirect download path)
import { DEFAULT_USER_AGENT, fetchWithTimeout } from '../../lib/http.ts';
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';

const HIDDEN_FILE_RE = /type="hidden" name="file" value="([^<"]*?)"/i;

/** Extracts the `file` value JD posts to /getfile.pl (DlFreeFr.java:203). */
export function extractDlFreeFileParam(html: string): string | null {
    const m = HIDDEN_FILE_RE.exec(html);
    return m ? m[1] : null;
}

export async function resolve(ctx: PluginContext): Promise<HosterResult> {
    const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    let resp: Response;
    try {
        resp = await fetchWithTimeout(ctx.url, { jar: ctx.jar, headers, timeoutMs: 15000 });
    } catch (err) {
        return { success: false, error: `DlFreeFr: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (resp.status === 404 || resp.status === 503) {
        return { success: false, error: `DlFreeFr: file not found (HTTP ${resp.status})` };
    }
    if (!resp.ok) {
        return { success: false, error: `DlFreeFr: HTTP ${resp.status}` };
    }

    const pageUrl = resp.url || ctx.url;
    const contentType = resp.headers.get('content-type') || '';
    const disposition = resp.headers.get('content-disposition') || '';
    // JD: "Direct download" branch - the link itself already streams the file.
    if (/attachment/i.test(disposition) || !contentType.includes('html')) {
        await resp.body?.cancel(); // don't download the file itself; mpv streams it
        return { success: true, url: pageUrl, referer: ctx.url, headers: { Referer: ctx.url } };
    }

    const html = await resp.text();
    if (/Trop de slots utilis/i.test(html)) {
        return { success: false, error: 'DlFreeFr: too many slots in use (IP blocked)' };
    }
    const file = extractDlFreeFileParam(html);
    if (!file) {
        return { success: false, error: 'DlFreeFr: hidden "file" field not found' };
    }

    const postUrl = new URL('/getfile.pl', pageUrl).toString();
    const postResp = await fetchWithTimeout(postUrl, {
        method: 'POST',
        jar: ctx.jar,
        redirect: 'manual',
        headers: {
            ...headers,
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: pageUrl,
        },
        body: new URLSearchParams({ file }).toString(),
        timeoutMs: 15000,
    });
    const loc = postResp.headers.get('location');
    if (loc && postResp.status >= 300 && postResp.status < 400) {
        return { success: true, url: new URL(loc, postUrl).toString(), referer: pageUrl };
    }
    if (postResp.status === 401) {
        return { success: false, error: 'DlFreeFr: password protected (Basic auth)', password_required: true };
    }
    return { success: false, error: `DlFreeFr: /getfile.pl returned HTTP ${postResp.status} without redirect` };
}
