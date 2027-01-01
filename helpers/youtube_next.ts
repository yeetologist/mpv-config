import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ResolverResult, runWithDeadline } from './lib/deadline';
import { ensureStreamProxyAndRegister } from './lib/stream_proxy.ts';

export interface VideoItem {
    id: string;
    title: string;
    channel: string;
    duration: string;
    url: string;
}

export interface YoutubeNextResult extends ResolverResult {
    videoId?: string;
    autoplay?: VideoItem | null;
    related?: VideoItem[];
}

export interface YoutubePreloadResult extends ResolverResult {
    videoId?: string;
    title?: string;
    videoUrl?: string;
    audioUrl?: string | null;
    proxied?: boolean;
    infoJson?: string;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const WATCH_BASE = 'https://www.youtube.com/watch?v=';
const PRELOAD_VIDEO_BYTES = 6 * 1024 * 1024;
const PRELOAD_AUDIO_BYTES = 1 * 1024 * 1024;
const RESOLVER_MAIN_PATH = join(dirname(fileURLToPath(import.meta.url)), 'resolver_main.ts');

interface TextRun {
    text?: string;
}

interface TextObj {
    simpleText?: string;
    runs?: TextRun[];
    content?: string;
}

function readText(obj: unknown): string {
    if (!obj || typeof obj !== 'object') return '';
    const t = obj as TextObj;
    if (typeof t.simpleText === 'string') return t.simpleText.trim();
    if (typeof t.content === 'string') return t.content.trim();
    if (Array.isArray(t.runs)) {
        return t.runs
            .map((r) => (typeof r?.text === 'string' ? r.text : ''))
            .join('')
            .trim();
    }
    return '';
}

function extractOverlayBadge(overlays: unknown): { duration: string; isShort: boolean } {
    if (!Array.isArray(overlays)) return { duration: '', isShort: false };
    let duration = '';
    let isShort = false;

    for (const overlay of overlays) {
        if (!overlay || typeof overlay !== 'object') continue;
        const o = overlay as Record<string, unknown>;

        const containers = [o.thumbnailBottomOverlayViewModel, o.thumbnailOverlayBadgeViewModel];
        for (const c of containers) {
            if (!c || typeof c !== 'object') continue;
            const badges = (c as { badges?: unknown }).badges;
            if (!Array.isArray(badges)) continue;
            for (const b of badges) {
                const vm = (b as { thumbnailBadgeViewModel?: Record<string, unknown> })?.thumbnailBadgeViewModel;
                if (!vm) continue;
                const style = typeof vm.badgeStyle === 'string' ? vm.badgeStyle : '';
                const text = typeof vm.text === 'string' ? vm.text.trim() : '';
                if (style.includes('SHORTS') || text.toUpperCase() === 'SHORTS') {
                    isShort = true;
                } else if (text && /\d+:\d+/.test(text) && !duration) {
                    duration = text;
                }
            }
        }

        const ts = o.thumbnailOverlayTimeStatusRenderer as Record<string, unknown> | undefined;
        if (ts) {
            const style = typeof ts.style === 'string' ? ts.style : '';
            const text = readText(ts.text);
            if (style.includes('SHORTS') || text.toUpperCase() === 'SHORTS') {
                isShort = true;
            } else if (text && /\d+:\d+/.test(text) && !duration) {
                duration = text;
            }
        }
    }

    return { duration, isShort };
}

function parseLockup(raw: Record<string, unknown>): VideoItem | null {
    const contentType = typeof raw.contentType === 'string' ? raw.contentType : '';
    if (contentType && contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;

    const id = typeof raw.contentId === 'string' ? raw.contentId : '';
    if (!VIDEO_ID_RE.test(id)) return null;

    const rendererCtx = raw.rendererContext as Record<string, unknown> | undefined;
    const cmd = (rendererCtx?.commandContext as Record<string, unknown> | undefined)?.onTap as
        | Record<string, unknown>
        | undefined;
    const inner = cmd?.innertubeCommand as Record<string, unknown> | undefined;
    if (inner?.reelWatchEndpoint) return null;
    const watchEndpoint = inner?.watchEndpoint as Record<string, unknown> | undefined;
    if (typeof watchEndpoint?.playlistId === 'string' && watchEndpoint.playlistId.startsWith('RD')) return null;

    const meta = (raw.metadata as Record<string, unknown> | undefined)?.lockupMetadataViewModel as
        | Record<string, unknown>
        | undefined;
    const title = readText(meta?.title);
    if (!title) return null;

    const rows = (
        (meta?.metadata as Record<string, unknown> | undefined)?.contentMetadataViewModel as
            | Record<string, unknown>
            | undefined
    )?.metadataRows;
    let channel = '';
    if (Array.isArray(rows) && rows.length > 0) {
        const firstParts = (rows[0] as { metadataParts?: unknown })?.metadataParts;
        if (Array.isArray(firstParts) && firstParts.length > 0) {
            channel = readText((firstParts[0] as { text?: unknown })?.text);
        }
    }

    const thumbOverlays = (
        (raw.contentImage as Record<string, unknown> | undefined)?.thumbnailViewModel as
            | Record<string, unknown>
            | undefined
    )?.overlays;
    const { duration, isShort } = extractOverlayBadge(thumbOverlays);
    if (isShort) return null;

    return {
        id,
        title,
        channel,
        duration,
        url: `${WATCH_BASE}${id}`,
    };
}

function parseCompactVideo(raw: Record<string, unknown>): VideoItem | null {
    const id = typeof raw.videoId === 'string' ? raw.videoId : '';
    if (!VIDEO_ID_RE.test(id)) return null;

    const nav = raw.navigationEndpoint as Record<string, unknown> | undefined;
    if (nav?.reelWatchEndpoint) return null;

    const { duration: overlayDur, isShort } = extractOverlayBadge(raw.thumbnailOverlays);
    if (isShort) return null;

    const title = readText(raw.title);
    if (!title) return null;

    const channel = readText(raw.longBylineText) || readText(raw.shortBylineText);
    const duration = readText(raw.lengthText) || overlayDur;

    return {
        id,
        title,
        channel,
        duration,
        url: `${WATCH_BASE}${id}`,
    };
}

export function parseNextResponse(
    data: unknown,
    sourceVideoId: string,
): {
    autoplay: VideoItem | null;
    related: VideoItem[];
} {
    const root = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;

    const results = (
        (
            (
                (root.contents as Record<string, unknown> | undefined)?.twoColumnWatchNextResults as
                    | Record<string, unknown>
                    | undefined
            )?.secondaryResults as Record<string, unknown> | undefined
        )?.secondaryResults as Record<string, unknown> | undefined
    )?.results;

    const related: VideoItem[] = [];
    const seen = new Set<string>([sourceVideoId]);

    if (Array.isArray(results)) {
        for (const entry of results) {
            if (!entry || typeof entry !== 'object') continue;
            const e = entry as Record<string, unknown>;
            let item: VideoItem | null = null;
            if (e.lockupViewModel && typeof e.lockupViewModel === 'object') {
                item = parseLockup(e.lockupViewModel as Record<string, unknown>);
            } else if (e.compactVideoRenderer && typeof e.compactVideoRenderer === 'object') {
                item = parseCompactVideo(e.compactVideoRenderer as Record<string, unknown>);
            }
            if (item && !seen.has(item.id)) {
                seen.add(item.id);
                related.push(item);
            }
        }
    }

    let autoplay: VideoItem | null = null;
    const autoRaw = (
        (
            (root.playerOverlays as Record<string, unknown> | undefined)?.playerOverlayRenderer as
                | Record<string, unknown>
                | undefined
        )?.autoplay as Record<string, unknown> | undefined
    )?.playerOverlayAutoplayRenderer as Record<string, unknown> | undefined;

    if (autoRaw && typeof autoRaw.videoId === 'string' && VIDEO_ID_RE.test(autoRaw.videoId)) {
        const autoId = autoRaw.videoId;
        const matchInRelated = related.find((r) => r.id === autoId);
        const title = readText(autoRaw.videoTitle) || matchInRelated?.title || '';
        const channel = readText(autoRaw.byline) || matchInRelated?.channel || '';
        const duration = matchInRelated?.duration || '';
        if (title && autoId !== sourceVideoId) {
            autoplay = {
                id: autoId,
                title,
                channel,
                duration,
                url: `${WATCH_BASE}${autoId}`,
            };
        }
    }

    if (autoplay) {
        const idx = related.findIndex((r) => r.id === autoplay.id);
        if (idx > 0) {
            related.splice(idx, 1);
            related.unshift(autoplay);
        } else if (idx === -1) {
            related.unshift(autoplay);
        }
    }

    return { autoplay, related };
}

export async function fetchYoutubeNext(videoId: string): Promise<YoutubeNextResult> {
    if (!VIDEO_ID_RE.test(videoId)) {
        return { success: false, error: `Invalid YouTube video ID: ${videoId}` };
    }

    const resp = await fetch('https://www.youtube.com/youtubei/v1/next', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
        },
        body: JSON.stringify({
            videoId,
            context: {
                client: {
                    clientName: 'WEB',
                    clientVersion: '2.20260301.00.00',
                    hl: 'en',
                    gl: 'US',
                },
            },
        }),
    });

    if (!resp.ok) {
        return { success: false, error: `YouTube InnerTube HTTP ${resp.status}` };
    }

    const data: unknown = await resp.json();
    const { autoplay, related } = parseNextResponse(data, videoId);

    return {
        success: true,
        videoId,
        autoplay,
        related,
    };
}

function normalizeHeaders(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string' && v.length > 0) out[k] = v;
    }
    return out;
}

export async function preloadYoutubeVideo(videoUrl: string, ytdlFormat: string): Promise<YoutubePreloadResult> {
    const target = videoUrl.trim();
    if (!target) {
        return { success: false, error: 'Missing video URL' };
    }
    const fmt = ytdlFormat.trim() || 'bestvideo[height<=?1440]+bestaudio/best[height<=?1440]/best';

    const proc = Bun.spawn(
        ['yt-dlp', '--no-playlist', '--ignore-config', '--no-warnings', '--dump-single-json', '-f', fmt, target],
        { stdout: 'pipe', stderr: 'pipe' },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);

    if (exitCode !== 0 || !stdout.trim()) {
        return { success: false, error: `yt-dlp exit ${exitCode}: ${stderr.trim().slice(0, 200)}` };
    }

    let info: Record<string, unknown>;
    try {
        info = JSON.parse(stdout) as Record<string, unknown>;
    } catch {
        return { success: false, error: 'yt-dlp returned invalid JSON' };
    }

    const videoId = typeof info.id === 'string' ? info.id : '';
    const title = typeof info.title === 'string' ? info.title : videoId;
    const baseHeaders = normalizeHeaders(info.http_headers);

    let rawVideoUrl = '';
    let videoHeaders = baseHeaders;
    let rawAudioUrl = '';
    let audioHeaders = baseHeaders;

    const reqFormats = Array.isArray(info.requested_formats)
        ? (info.requested_formats as Array<Record<string, unknown>>)
        : null;

    if (reqFormats && reqFormats.length > 0) {
        const videoFmt = reqFormats.find((f) => typeof f.vcodec === 'string' && f.vcodec !== 'none') ?? reqFormats[0];
        const audioFmt = reqFormats.find((f) => f !== videoFmt && typeof f.acodec === 'string' && f.acodec !== 'none');
        rawVideoUrl = typeof videoFmt?.url === 'string' ? videoFmt.url : '';
        videoHeaders = { ...baseHeaders, ...normalizeHeaders(videoFmt?.http_headers) };
        if (audioFmt && typeof audioFmt.url === 'string') {
            rawAudioUrl = audioFmt.url;
            audioHeaders = { ...baseHeaders, ...normalizeHeaders(audioFmt.http_headers) };
        }
    } else if (typeof info.url === 'string') {
        rawVideoUrl = info.url;
    }

    if (!rawVideoUrl) {
        return { success: false, error: 'yt-dlp returned no playable stream URL' };
    }

    const [vReg, aReg] = await Promise.all([
        ensureStreamProxyAndRegister(RESOLVER_MAIN_PATH, rawVideoUrl, videoHeaders, PRELOAD_VIDEO_BYTES),
        rawAudioUrl
            ? ensureStreamProxyAndRegister(RESOLVER_MAIN_PATH, rawAudioUrl, audioHeaders, PRELOAD_AUDIO_BYTES)
            : Promise.resolve(null),
    ]);

    const finalVideoUrl = vReg.success && vReg.url ? vReg.url : rawVideoUrl;
    const finalAudioUrl = rawAudioUrl ? (aReg?.success && aReg.url ? aReg.url : rawAudioUrl) : null;

    const compactInfo = {
        id: info.id,
        title: info.title,
        channel: info.channel,
        uploader: info.uploader,
        creator: info.creator,
        upload_date: info.upload_date,
        view_count: info.view_count,
        like_count: info.like_count,
        duration: info.duration,
        description: info.description,
        thumbnail: info.thumbnail,
        webpage_url: info.webpage_url,
        original_url: info.original_url,
        extractor_key: info.extractor_key ?? 'Youtube',
    };

    return {
        success: true,
        videoId,
        title,
        videoUrl: finalVideoUrl,
        audioUrl: finalAudioUrl,
        proxied: Boolean(vReg.success && vReg.url),
        infoJson: JSON.stringify(compactInfo),
    };
}

if (import.meta.main) {
    if (process.argv[2] === '--preload') {
        const videoUrl = process.argv[3] ?? '';
        const ytdlFormat = process.argv[4] ?? '';
        const result = await runWithDeadline(() => preloadYoutubeVideo(videoUrl, ytdlFormat), 25, 'youtube_preload');
        process.stdout.write(`${JSON.stringify(result)}\n`);
    } else {
        const videoId = process.argv[2] ?? '';
        const result = await runWithDeadline(() => fetchYoutubeNext(videoId), 15, 'youtube_next');
        process.stdout.write(`${JSON.stringify(result)}\n`);
    }
}
