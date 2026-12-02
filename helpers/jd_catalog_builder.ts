/**
 * JDownloader mirror catalog, exclusion manifest, and Lua O(1) registry generator.
 *
 * Scans <JD_MIRROR>/svn_trunk/src/jd/plugins/{hoster,decrypter} against the target
 * plugin list (`helpers/generated/jd_target_list.json`) and generates:
 *   - helpers/generated/jd_catalog.json
 *   - helpers/generated/jd_exclusions.json
 *   - script-modules/jd_registry.lua
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineType, PluginCatalog, PluginCatalogEntry, PluginSpec } from './lib/plugin_types.ts';

export interface TargetList {
    hosters: string[];
    decrypters: string[];
}

export interface ExclusionEntry {
    id: string;
    kind: 'hoster' | 'decrypter';
    reason:
        | 'usenet'
        | 'captcha_solver'
        | 'multihoster'
        | 'pastebin'
        | 'jd_internal'
        | 'static_image_or_manga'
        | 'ebook_doc'
        | 'software_apk_rom_mod'
        | 'text_or_lyrics_or_subs';
}

export interface CoverageAudit {
    target_total: number;
    already_implemented: number;
    excluded: number;
    eligible_total: number;
    eligible_implemented: number;
    eligible_remaining: number;
    hoster_domains_active: number;
    decrypter_domains_active: number;
    by_engine: Record<string, { total: number; implemented: number }>;
}

const PLUGINS_REL = 'svn_trunk/src/jd/plugins';

// Existing 15 hand-tuned mpv resolvers — NEVER shadowed by jd_registry.lua
export const EXISTING_HOSTERS = new Set([
    'AllDebridCom',
    'Bunkr',
    'CyberdropMe',
    'CyberfileSu',
    'DoodstreamCom',
    'FileDitchCom',
    'FilesterMe',
    'GofileIo',
    'LulustreamCom',
    'MydaddyCc',
    'PixeldrainCom',
    'SaintTo',
]);

export const EXISTING_DECRYPTERS = new Set([
    'BunkrAlbum',
    'CyberdropMeAlbum',
    'FilesterMeFolder',
    'GoFileIoCrawler',
    'GofileIoCrawler',
    'MegaNzFolder',
    'PixeldrainComFolder',
]);

// Hard-blocked domain patterns owned by the existing 15 hand-tuned resolvers
export const RESERVED_DOMAIN_PATTERNS: RegExp[] = [
    /(?:^|\.)pixeldrain\.[a-z.]+$/i,
    /(?:^|\.)pixeldra\.in$/i,
    /(?:^|\.)gofile\.io$/i,
    /(?:^|\.)alldebrid\.[a-z.]+$/i,
    /(?:^|\.)bunkrr?\.[a-z.]+$/i,
    /(?:^|\.)bunkrrr\.org$/i,
    /(?:^|\.)cyberdrop\.(?:cr|me|to|cc|ch)$/i,
    /(?:^|\.)cyberfile\.(?:me|su)$/i,
    /(?:^|\.)fileditch[a-z]*\.[a-z]+$/i,
    /(?:^|\.)theditch\.st$/i,
    /(?:^|\.)embedditch\.st$/i,
    /(?:^|\.)lumitakesomega3daily\.xyz$/i,
    /(?:^|\.)filester\.[a-z]+$/i,
    /(?:^|\.)mydaddy\.cc$/i,
    /(?:^|\.)hqporner(?:pro)?\.com$/i,
    /(?:^|\.)ppvs?\.(?:st|tj|pk|rw|ms|bi|ug)$/i,
    /(?:^|\.)taifood-blog\.asia$/i,
    /(?:^|\.)tim-streams\.com$/i,
    /(?:^|\.)timst\.(?:top|cfd)$/i,
    /(?:^|\.)turbo(?:vid)?\.cr$/i,
    /(?:^|\.)saint2?\.(?:to|su|cr)$/i,
    /(?:^|\.)mega\.(?:nz|co\.nz)$/i,
];

export const RESERVED_EXACT_DOMAINS = new Set([
    // DoodStream domains
    'dood.re',
    'doods.pro',
    'dood.so',
    'doodstream.com',
    'dood.to',
    'doodapi.com',
    'dood.watch',
    'dood.cx',
    'doodstream.co',
    'dood.la',
    'dood.ws',
    'dood.pm',
    'dood.sh',
    'dood.one',
    'dood.tech',
    'dood.wf',
    'dood.yt',
    'dooood.com',
    'ds2play.com',
    'ds2video.com',
    'd0o0d.com',
    'do0od.com',
    'd0000d.com',
    'd000d.com',
    'dood.li',
    'dood.work',
    'dooodster.com',
    'vidply.com',
    'do7go.com',
    'all3do.com',
    'doply.net',
    'vide0.net',
    'vvide0.com',
    'd-s.io',
    'dsvplay.com',
    'myvidplay.com',
    'playmogo.com',
    // LuluStream domains
    'lulustream.com',
    'luluvdo.com',
    'luluvid.com',
    'lulu.st',
    'tnmr.org',
    'lulu0.ovh',
    'luluvdoo.com',
    'cdn1.site',
    'lulust.com',
    'luluvido.com',
    'lplaygo.com',
]);

// Broad domains that MUST have Lua path guards so unrelated URLs are never hijacked
export const BROAD_PATH_GUARDS: Record<string, string> = {
    'amazon.com': '^/clouddrive/',
    'workers.dev': '^/.+',
    'workers.cloudflare.com': '^/.+',
    'drive.google.com': '^/(file/d/|open%?|uc%?|drive/folders/|folderview)',
    'docs.google.com': '^/(file/d/|uc%?)',
    'drive.usercontent.google.com': '^/download',
    'photos.google.com': '^/(share/|u/%d+/share/)',
    'onedrive.live.com': '^/(redir|embed|download|%?)',
    '1drv.ms': '^/[a-zA-Z]/',
    'box.com': '^/(s/|shared/)',
    'icloud.com': '^/(iclouddrive|photos)/',
    'ok.ru': '^/(video|videoembed|live)/',
    'redirect.codes': '^/.+',
    'disk.yandex.com': '^/[id]/',
    'disk.yandex.ru': '^/[id]/',
    'disk.yandex.net': '^/[id]/',
    'yadi.sk': '^/[id]/',
};

const JD_INTERNALS = new Set([
    'DirectHTTP',
    'FileSystem',
    'Ftp',
    'GenericF4M',
    'GenericM3u8',
    'GenericUseNet',
    'GooglePremium',
    'JdLog',
    'LinkCrawlerRetry',
]);

// Explicit non-media exclusion patterns (never match video/audio/cloud file hosters)
const EXCLUDE_IMAGE_MANGA_RE =
    /^(?:Img(?:Shot|bb|click|baron|bank|cubby|nova|porn|pv|Spice|Src|ur)|ImxTo|Image(?:Fap|Netz|pond|sHack|twist|Venue)|FastPic|DepicMe|Fappic|Hotpic|Pic(?:baron|drop|host|state)|Pimpandhost|Pix(?:host|iv|aBay|Route)|JpgChurch|Booru|Danbooru|Gelbooru|Safebooru|BatoTo|Manga(?:fox|town|dex|here|park|katana)|Nhentai|EightMuses|EHentai|Fakku|Palcomix|Digitalcomicmuseum|Artstation|DeviantArt|Furaffinity|FivehundretPx|Huaban|OneXCom|ModelKartei|ListalCom|LusciousNet|BdsmlrCom|GiphyCom|Animegalleries|HentaiFoundry)/i;

const EXCLUDE_EBOOK_DOC_RE = /^(?:Epubbooks|Pdfdrive|LibGen|Issuu|Docdroid|Docplayer|DociPl|Docworkspace|Novelcool)/i;

const EXCLUDE_SOFTWARE_ROM_RE =
    /^(?:Apkmirror|Apkadmin|Liteapks|Coolrom|EmuParadise|HshopErista|ModDb|ModTheSims|Modsbase|Modsfire|ModsTo|Nexusmods|GameMaps|GamesDatabase|GamesReveur|OldGames|Majorgeeks|FileHippo|FileHorse|ChipDe|CnetCom|MicrosoftCom|OracleCom|MathworksCom|FourPlayersDe|FivemodFileRu|FreetpOrg|MegagamesCom|MobilismOrg|ForumXDADevelopers)/i;

const EXCLUDE_TEXT_LYRICS_SUBS_RE = /^(?:OpenSubtitles|Lololyrics|Literotica|Anotepad|Pastebin|Paste2|NFormation)/i;

// Safety allowlist: known media/cloud hosters that must never be accidentally excluded
const MEDIA_ALLOWLIST = new Set([
    'GoogleDrive',
    'GoogleDriveDirectoryIndex',
    'GooglePhotos',
    'OneDriveLiveCom',
    'DiskYandexNet',
    'KemonoParty',
    'TeraboxCom',
    'BoxCom',
    'PCloudCom',
    'KoofrNet',
    'OneFichierCom',
    'MegaNz',
    'MegaConz',
    'BuzzheavierCom',
    'FuckingfastCo',
    'KrakenfilesCom',
    'SendCm',
    'OkRu',
    'MissavCom',
    'HanimeTv',
    'MotherLessCom',
    'LixstreamCom',
    'MixdropCo',
    'StreamtapeCom',
    'BysejikuarCom',
    'FilemoonSx',
    'VidguardTo',
    'FilelionsTo',
    'VoeSx',
    'VidozaNet',
    'DroploadIo',
    'BigwarpIo',
    'Mp4UploadCom',
    'AkwamCc',
    'KwikCx',
    'PlayhydraxCom',
    'MediafilesCc',
    'UpfilesIo',
    'DatanodesTo',
    'FexNet',
    'FilesFm',
    'GigafileNu',
    'IcedriveNet',
]);

export function isReservedDomain(domain: string): boolean {
    const d = domain.toLowerCase().replace(/^www\./, '');
    if (RESERVED_EXACT_DOMAINS.has(d)) return true;
    return RESERVED_DOMAIN_PATTERNS.some((re) => re.test(d));
}

export function isValidDomain(raw: string): boolean {
    const d = raw.trim().toLowerCase();
    if (!d || d.length > 120) return false;
    if (!d.includes('.')) return false;
    if (/[\s/\\:*?"<>|]/.test(d)) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(d)) return false;
    return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(d);
}

export function parseTargetMarkdown(mdPath: string): TargetList {
    const text = readFileSync(mdPath, 'utf8');
    let section: '' | 'hoster' | 'decrypter' = '';
    const hosters: string[] = [];
    const decrypters: string[] = [];

    for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('## Remaining Hoster')) section = 'hoster';
        else if (line.startsWith('## Remaining Decrypter') || line.startsWith('## Remaining Crawler'))
            section = 'decrypter';
        else if (line.startsWith('## ')) section = '';

        const m = /^\| `([^`]+)`/.exec(line);
        if (m && section) {
            if (section === 'hoster') hosters.push(m[1]);
            else decrypters.push(m[1]);
        }
    }

    return {
        hosters: Array.from(new Set(hosters)).sort(),
        decrypters: Array.from(new Set(decrypters)).sort(),
    };
}

function extractDomainsFromJava(
    src: string,
    pluginsBase: string,
    depth = 0,
): { domains: string[]; deadDomains: string[]; mainDomain?: string } {
    const domains = new Set<string>();
    const deadDomains = new Set<string>();

    // 1. getPluginDomains() arrays or delegation (`return OtherClass.getPluginDomains()`)
    const gpdM = /getPluginDomains\s*\(\s*\)\s*\{([\s\S]{0,12000}?)\n {4}\}/.exec(src);
    if (gpdM) {
        const body = gpdM[1];
        for (const m of body.matchAll(/new\s+String\[\]\s*\{([^}]*)\}/gs)) {
            for (const s of m[1].matchAll(/"([^"]+)"/g)) {
                const d = s[1].toLowerCase().replace(/^www\./, '');
                if (isValidDomain(d)) domains.add(d);
            }
        }
        for (const m of body.matchAll(/\.add\(\s*"([^"]+)"\s*\)/g)) {
            const d = m[1].toLowerCase().replace(/^www\./, '');
            if (isValidDomain(d)) domains.add(d);
        }
        if (domains.size === 0 && depth < 3) {
            const deleg = /return\s+(?:[\w.]+\.)?(\w+)\.getPluginDomains\s*\(/.exec(body);
            if (deleg) {
                const targetClass = deleg[1];
                for (const sub of ['decrypter', 'hoster']) {
                    const p = join(pluginsBase, sub, `${targetClass}.java`);
                    if (existsSync(p)) {
                        const subRes = extractDomainsFromJava(readFileSync(p, 'utf8'), pluginsBase, depth + 1);
                        for (const d of subRes.domains) domains.add(d);
                        for (const d of subRes.deadDomains) deadDomains.add(d);
                        break;
                    }
                }
            }
        }
    }

    // 2. Fallback: @HostPlugin / @DecrypterPlugin names = { ... } or dependencies = { OtherClass.class }
    if (domains.size === 0) {
        const annot = /@(?:HostPlugin|DecrypterPlugin)\s*\([\s\S]*?names\s*=\s*\{([^}]*)\}/m.exec(src);
        if (annot) {
            for (const s of annot[1].matchAll(/"([^"]+)"/g)) {
                const d = s[1].toLowerCase().replace(/^www\./, '');
                if (isValidDomain(d)) domains.add(d);
            }
        }
    }
    if (domains.size === 0 && depth < 3) {
        const depM = /dependencies\s*=\s*\{\s*(?:[\w.]+\.)?(\w+)\.class\s*\}/.exec(src);
        if (depM) {
            const targetClass = depM[1];
            for (const sub of ['decrypter', 'hoster']) {
                const p = join(pluginsBase, sub, `${targetClass}.java`);
                if (existsSync(p)) {
                    const subRes = extractDomainsFromJava(readFileSync(p, 'utf8'), pluginsBase, depth + 1);
                    for (const d of subRes.domains) domains.add(d);
                    for (const d of subRes.deadDomains) deadDomains.add(d);
                    break;
                }
            }
        }
    }

    // 3. Fallback: first new String[] { ... } in file if still empty
    if (domains.size === 0) {
        const firstArr = /new\s+String\[\]\s*\{([^}]*)\}/s.exec(src.slice(0, 8000));
        if (firstArr) {
            for (const s of firstArr[1].matchAll(/"([^"]+)"/g)) {
                const d = s[1].toLowerCase().replace(/^www\./, '');
                if (isValidDomain(d)) domains.add(d);
            }
        }
    }

    // 4. getDeadDomains()
    const deadIdx = src.indexOf('getDeadDomains');
    if (deadIdx >= 0) {
        const chunk = src.slice(deadIdx, deadIdx + 6000);
        const endIdx = chunk.indexOf('\n    }');
        const body = endIdx > 0 ? chunk.slice(0, endIdx) : chunk.slice(0, 4000);
        for (const m of body.matchAll(/"([^"]+)"/g)) {
            const d = m[1].toLowerCase().replace(/^www\./, '');
            if (isValidDomain(d)) deadDomains.add(d);
        }
    }

    // 5. Main domain hint
    let mainDomain: string | undefined;
    const mainM =
        /(?:MAIN_[A-Z0-9_]*DOMAIN|getMainDomain\(\)\s*\{[\s\S]{0,120}?return)\s*=?\s*"([^"]+)"/.exec(src) || undefined;
    if (mainM && isValidDomain(mainM[1])) {
        mainDomain = mainM[1].toLowerCase().replace(/^www\./, '');
    } else if (domains.size > 0) {
        mainDomain = Array.from(domains)[0];
    }

    return {
        domains: Array.from(domains).sort(),
        deadDomains: Array.from(deadDomains).sort(),
        mainDomain,
    };
}

function extractFlags(engine: EngineType, src: string): Record<string, boolean | string | number | string[]> {
    const flags: Record<string, boolean | string | number | string[]> = {};
    if (engine === 'xfs') {
        if (/isVideohosterEmbed\s*\([\s\S]{0,120}?return\s+true/.test(src)) flags.isVideohosterEmbed = true;
        if (/isVideohoster_enforce_video_filename\s*\([\s\S]{0,120}?return\s+true/.test(src)) {
            flags.isVideohoster_enforce_video_filename = true;
        }
        if (/isVideohosterMultiQuality\s*\([\s\S]{0,120}?return\s+true/.test(src))
            flags.isVideohosterMultiQuality = true;
        if (/isVideohosterEmbedHTML\s*\([\s\S]{0,120}?return\s+true/.test(src)) flags.isVideohosterEmbedHTML = true;
        if (/supports_availablecheck_alt\s*\([\s\S]{0,120}?return\s+false/.test(src))
            flags.supports_availablecheck_alt = false;
        if (/useAPI\s*\([\s\S]{0,120}?return\s+true/.test(src)) flags.useAPI = true;
    } else if (engine === 'kvs') {
        if (/hasCaptcha\s*\([\s\S]{0,120}?return\s+true/.test(src)) flags.hasCaptcha = true;
        if (/isEmbed\s*\([\s\S]{0,120}?return\s+true/.test(src)) flags.isEmbed = true;
    } else if (engine === 'yetishare') {
        if (/supports_availablecheck_filename_abuse\s*\([\s\S]{0,120}?return\s+false/.test(src)) {
            flags.supports_availablecheck_filename_abuse = false;
        }
    } else if (engine === 'adlinkfly') {
        const waitM = /getWaitSeconds\s*\([\s\S]{0,120}?return\s+(\d+)/.exec(src);
        if (waitM) flags.waitSeconds = Number.parseInt(waitM[1], 10);
    }
    return flags;
}

function classifyExclusion(
    id: string,
    kind: 'hoster' | 'decrypter',
    parent: string,
    src: string,
): ExclusionEntry['reason'] | null {
    if (MEDIA_ALLOWLIST.has(id)) return null;
    if (JD_INTERNALS.has(id) || /FEATURE\.INTERNAL/.test(src)) return 'jd_internal';
    if (parent === 'UseNet' || /FEATURE\.USENET/.test(src)) return 'usenet';
    if (parent.includes('CaptchaSolver')) return 'captcha_solver';
    if (kind === 'hoster' && /FEATURE\.MULTIHOST/.test(src)) return 'multihoster';
    if (parent === 'AbstractPastebinHoster' || parent === 'AbstractPastebinCrawler' || /FEATURE\.PASTEBIN/.test(src)) {
        return 'pastebin';
    }
    if (
        parent === 'ImgShotCore' ||
        parent === 'AbstractChan' ||
        /FEATURE\.IMAGE_HOST|FEATURE\.IMAGE_GALLERY/.test(src) ||
        /^ImgBoxCom/i.test(id)
    ) {
        return 'static_image_or_manga';
    }
    if (EXCLUDE_IMAGE_MANGA_RE.test(id)) return 'static_image_or_manga';
    if (EXCLUDE_EBOOK_DOC_RE.test(id)) return 'ebook_doc';
    if (EXCLUDE_SOFTWARE_ROM_RE.test(id)) return 'software_apk_rom_mod';
    if (EXCLUDE_TEXT_LYRICS_SUBS_RE.test(id)) return 'text_or_lyrics_or_subs';
    return null;
}

function detectEngine(kind: 'hoster' | 'decrypter', parent: string, id: string, src: string): EngineType {
    if (kind === 'hoster') {
        if (parent === 'XFileSharingProBasic' || parent === 'XFileSharingProBasicSpecialFilejoker') return 'xfs';
        if (parent === 'KernelVideoSharingComV2') return 'kvs';
        if (parent === 'YetiShareCore') return 'yetishare';
        if (parent === 'K2SApi') return 'k2s';
        if (parent === 'TurbobitCore') return 'turbobit';
        if (parent === 'VideoFCTwoCore') return 'videofc2';
        if (parent === 'EvilangelCore') return 'evilangel';
        if (
            /FEATURE\.(?:VIDEO_STREAMING|AUDIO_STREAMING|XXX)/.test(src) ||
            /\.m3u8|\.mp4|video_url|<video|<source|sources\s*:/i.test(src)
        ) {
            return 'jd_video_spec';
        }
        return 'jd_file_spec';
    }
    if (parent === 'PornEmbedParser') return 'porn_embed';
    if (parent === 'MightyScriptAdLinkFly') return 'adlinkfly';
    if (parent.includes('GenericHTTPDirectoryIndexCrawler')) return 'http_dir_index';
    if (parent === 'abstractSafeLinking') return 'safelinking';
    if (
        /folder|album|playlist|list|gallery|collection|series|season|channel|crawler|dir|user|profile|posts/i.test(id)
    ) {
        return 'jd_folder_spec';
    }
    return 'jd_redirector_spec';
}

function unescapeJavaStringLiteral(raw: string): string {
    return raw
        .replace(/\\\\/g, '\u0000')
        .replace(/\\"/g, '"')
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replaceAll('\u0000', '\\');
}

export function sanitizeJavaRegexToJs(raw: string): string | null {
    let s = unescapeJavaStringLiteral(raw).trim();
    if (s.length < 6 || s.length > 260) return null;
    // Strip leading Java inline flags (?i), (?s), (?m), (?is), (?im), etc.
    s = s.replace(/^\(\?[ismuxd-]+\)/g, '');
    // Reject unsupported Java-only regex constructs
    if (/\(\?[ismuxd-]*[:)]/.test(s) || /\(\?>/.test(s) || /[+*?]\+/.test(s) || /\\p\{/i.test(s) || /\\[QEA]/.test(s)) {
        return null;
    }
    try {
        new RegExp(s, 'i');
        return s;
    } catch {
        return null;
    }
}

const SPEC_LINK_REGEX_HINT =
    /(?:https?:|\/\/|\.m3u8|\.mp4|\.mp3|video|source|file|download|iframe|embed|href=|src=|location|dllink|stream|play)/i;
const SPEC_LINK_REGEX_SKIP = /(?:<title|<h1|filesize|file\s*size|mb|gb|kb|bytes|error|not\s+found|deleted|removed)/i;
const SPEC_JSON_MEDIA_KEYS = new Set([
    'url',
    'file',
    'link',
    'src',
    'hls',
    'mp4',
    'video_url',
    'download_url',
    'downloadUrl',
    'dlink',
    'stream',
    'direct_link',
    'href',
    'media_url',
    'play_url',
    'sources',
    'video',
]);

export function extractPluginSpec(src: string, kind: 'hoster' | 'decrypter'): PluginSpec {
    const regexes: string[] = [];
    const seenRe = new Set<string>();
    const addRegex = (raw: string) => {
        if (regexes.length >= 8) return;
        const clean = sanitizeJavaRegexToJs(raw);
        if (!clean || seenRe.has(clean)) return;
        if (!SPEC_LINK_REGEX_HINT.test(clean) || SPEC_LINK_REGEX_SKIP.test(clean)) return;
        seenRe.add(clean);
        regexes.push(clean);
    };

    for (const m of src.matchAll(/\.getRegex\(\s*"((?:[^"\\]|\\.)+)"\s*\)/g)) {
        addRegex(m[1]);
    }
    for (const m of src.matchAll(/Pattern\.compile\(\s*"((?:[^"\\]|\\.)+)"/g)) {
        addRegex(m[1]);
    }

    const offlineRegexes: string[] = [];
    const seenOff = new Set<string>();
    for (const m of src.matchAll(/containsHTML\(\s*"((?:[^"\\]|\\.)+)"\s*\)[\s\S]{0,160}?FILE_NOT_FOUND/g)) {
        if (offlineRegexes.length >= 4) break;
        const clean = sanitizeJavaRegexToJs(m[1]);
        if (clean && !seenOff.has(clean)) {
            seenOff.add(clean);
            offlineRegexes.push(clean);
        }
    }

    const jsonKeys = new Set<string>();
    for (const m of src.matchAll(/(?:PluginJSonUtils\.getJson\([^,]+,\s*|\.get\(\s*)"([A-Za-z0-9_]+)"\s*\)/g)) {
        if (SPEC_JSON_MEDIA_KEYS.has(m[1])) jsonKeys.add(m[1]);
    }

    const apiUrls = new Set<string>();
    for (const m of src.matchAll(/"((?:https?:\/\/[^"\s]+)?\/(?:api|ajax|v1|v2)\/[a-zA-Z0-9_/-]{2,80})"/g)) {
        if (apiUrls.size >= 4) break;
        apiUrls.add(m[1]);
    }

    const formM = /getFormby(?:Action|Property|Key)\(\s*(?:"[^"]*"\s*,\s*)?"([^"]{2,80})"\s*\)/.exec(src);
    const spec: PluginSpec = {};
    if (regexes.length > 0) spec.regexes = regexes;
    if (offlineRegexes.length > 0) spec.offlineRegexes = offlineRegexes;
    if (apiUrls.size > 0) spec.apiUrls = Array.from(apiUrls);
    if (jsonKeys.size > 0) spec.jsonKeys = Array.from(jsonKeys).sort();
    if (formM) spec.formMatch = formM[1];
    if (/getRedirectLocation\s*\(/.test(src)) spec.followsRedirect = true;
    if (kind === 'decrypter' && /HTMLParser\.getHttpLinks/.test(src)) spec.usesHttpLinks = true;
    if (/FEATURE\.COOKIE_LOGIN_ONLY/.test(src)) spec.cookieLoginOnly = true;
    if (/CaptchaHelper|getCaptchaCode/.test(src)) spec.hasCaptcha = true;
    if (/FEATURE\.AUDIO_STREAMING/.test(src)) spec.isAudio = true;
    return spec;
}

function luaQuote(s: string): string {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function renderLuaRegistry(catalog: PluginCatalog): string {
    const hostEntries: [string, string][] = [];
    const folderEntries: [string, string][] = [];

    for (const entry of Object.values(catalog.hosters)) {
        if (!entry.implemented) continue;
        for (const d of entry.domains) {
            if (!isValidDomain(d) || isReservedDomain(d)) continue;
            hostEntries.push([d, entry.id]);
        }
    }
    for (const entry of Object.values(catalog.decrypters)) {
        if (!entry.implemented) continue;
        for (const d of entry.domains) {
            if (!isValidDomain(d) || isReservedDomain(d)) continue;
            folderEntries.push([d, entry.id]);
        }
    }

    // Deduplicate deterministically (first alphabetical plugin wins if domain appears twice)
    const dedup = (pairs: [string, string][]): [string, string][] => {
        const map = new Map<string, string>();
        for (const [dom, id] of pairs.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))) {
            if (!map.has(dom)) map.set(dom, id);
        }
        return Array.from(map.entries());
    };

    const uniqueHosts = dedup(hostEntries);
    const uniqueFolders = dedup(folderEntries);

    const lines: string[] = [
        '-- AUTO-GENERATED by helpers/jd_sync.ts --build-catalog. Do not edit by hand.',
        '-- Pure O(1) domain lookup tables for implemented JDownloader engines & standalone plugins.',
        'local M = {}',
        '',
        'M.HOST_MAP = {',
        ...uniqueHosts.map(([d, id]) => `    [${luaQuote(d)}] = ${luaQuote(id)},`),
        '}',
        '',
        'M.FOLDER_HOST_MAP = {',
        ...uniqueFolders.map(([d, id]) => `    [${luaQuote(d)}] = ${luaQuote(id)},`),
        '}',
        '',
        'M.BROAD_PATH_GUARDS = {',
        ...Object.entries(BROAD_PATH_GUARDS)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([d, pat]) => `    [${luaQuote(d)}] = ${luaQuote(pat)},`),
        '}',
        '',
        'return M',
        '',
    ];
    return lines.join('\n');
}

export function buildCatalogAndRegistry(
    mirrorDir: string,
    mpvDir: string,
    listMdPath?: string,
): { catalog: PluginCatalog; exclusions: ExclusionEntry[]; audit: CoverageAudit } {
    const genDir = join(mpvDir, 'helpers', 'generated');
    const modDir = join(mpvDir, 'script-modules');
    mkdirSync(genDir, { recursive: true });
    mkdirSync(modDir, { recursive: true });

    const targetListPath = join(genDir, 'jd_target_list.json');
    let targets: TargetList;
    if (listMdPath && existsSync(listMdPath)) {
        targets = parseTargetMarkdown(listMdPath);
        writeFileSync(targetListPath, `${JSON.stringify(targets, null, 2)}\n`, 'utf8');
    } else if (existsSync(targetListPath)) {
        targets = JSON.parse(readFileSync(targetListPath, 'utf8')) as TargetList;
    } else {
        throw new Error(
            `Target list not found at ${targetListPath}. Pass --list-md <path-to-jdownloader_not_in_ytdlp.md> once to initialize it.`,
        );
    }

    const pluginsBase = join(mirrorDir, PLUGINS_REL);
    const catalog: PluginCatalog = {
        generated_at: new Date().toISOString(),
        hosters: {},
        decrypters: {},
        domainToHoster: {},
        domainToDecrypter: {},
    };
    const exclusions: ExclusionEntry[] = [];
    const pluginSpecs: Record<string, PluginSpec> = {};
    let alreadyImplemented = 0;

    const processList = (names: string[], kind: 'hoster' | 'decrypter') => {
        const existingSet = kind === 'hoster' ? EXISTING_HOSTERS : EXISTING_DECRYPTERS;
        const subDir = kind === 'hoster' ? 'hoster' : 'decrypter';
        const pluginRelDir = kind === 'hoster' ? 'plugins/hosters' : 'plugins/decrypters';

        for (const id of names) {
            if (existingSet.has(id)) {
                alreadyImplemented++;
                continue;
            }
            const javaPath = join(pluginsBase, subDir, `${id}.java`);
            if (!existsSync(javaPath)) continue;
            const src = readFileSync(javaPath, 'utf8');
            const parentM = /class\s+\w+\s+extends\s+([\w.]+)/.exec(src);
            const parent = parentM ? parentM[1] : '';

            const exReason = classifyExclusion(id, kind, parent, src);
            if (exReason) {
                exclusions.push({ id, kind, reason: exReason });
                continue;
            }

            const engine = detectEngine(kind, parent, id, src);
            const { domains, deadDomains, mainDomain } = extractDomainsFromJava(src, pluginsBase);
            const filteredDomains = domains.filter((d) => !isReservedDomain(d));

            // Check if a standalone override file exists even for an engine subclass
            const standaloneRel = `${pluginRelDir}/${id}.ts`;
            const hasStandalone = existsSync(join(mpvDir, 'helpers', standaloneRel));
            const hasEngine = engine !== 'standalone' && existsSync(join(mpvDir, 'helpers', 'engines', `${engine}.ts`));

            const effectiveEngine: EngineType = hasStandalone ? 'standalone' : engine;
            const implemented = hasStandalone || hasEngine;
            const flags = extractFlags(engine, src);

            // Standalone ports may still delegate to their spec engine, so keep the spec either way
            if (
                engine === 'jd_video_spec' ||
                engine === 'jd_file_spec' ||
                engine === 'jd_folder_spec' ||
                engine === 'jd_redirector_spec'
            ) {
                const spec = extractPluginSpec(src, kind);
                if (Object.keys(spec).length > 0) {
                    pluginSpecs[`${kind}:${id}`] = spec;
                }
            }

            const entry: PluginCatalogEntry = {
                id,
                kind,
                engine: effectiveEngine,
                ...(hasStandalone ? { modulePath: standaloneRel } : {}),
                implemented,
                domains: filteredDomains,
                deadDomains,
                ...(mainDomain ? { mainDomain } : {}),
                ...(Object.keys(flags).length > 0 ? { flags } : {}),
            };

            if (kind === 'hoster') {
                catalog.hosters[id] = entry;
                for (const d of filteredDomains) {
                    if (!catalog.domainToHoster[d]) catalog.domainToHoster[d] = id;
                }
            } else {
                catalog.decrypters[id] = entry;
                for (const d of filteredDomains) {
                    if (!catalog.domainToDecrypter[d]) catalog.domainToDecrypter[d] = id;
                }
            }
        }
    };

    processList(targets.hosters, 'hoster');
    processList(targets.decrypters, 'decrypter');

    writeFileSync(join(genDir, 'jd_catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
    writeFileSync(join(genDir, 'jd_exclusions.json'), `${JSON.stringify(exclusions, null, 2)}\n`, 'utf8');
    writeFileSync(join(genDir, 'jd_plugin_specs.json'), `${JSON.stringify(pluginSpecs, null, 2)}\n`, 'utf8');
    writeFileSync(join(modDir, 'jd_registry.lua'), renderLuaRegistry(catalog), 'utf8');

    const audit = computeAudit(targets, catalog, exclusions, alreadyImplemented);
    return { catalog, exclusions, audit };
}

function computeAudit(
    targets: TargetList,
    catalog: PluginCatalog,
    exclusions: ExclusionEntry[],
    alreadyImplemented: number,
): CoverageAudit {
    const allEligible = [...Object.values(catalog.hosters), ...Object.values(catalog.decrypters)];
    const byEngine: Record<string, { total: number; implemented: number }> = {};
    let eligibleImplemented = 0;
    const activeHosterDomains = new Set<string>();
    const activeDecrypterDomains = new Set<string>();

    for (const e of allEligible) {
        const slot = byEngine[e.engine] ?? { total: 0, implemented: 0 };
        slot.total++;
        if (e.implemented) {
            slot.implemented++;
            eligibleImplemented++;
            for (const d of e.domains) {
                if (e.kind === 'hoster') activeHosterDomains.add(d);
                else activeDecrypterDomains.add(d);
            }
        }
        byEngine[e.engine] = slot;
    }

    return {
        target_total: targets.hosters.length + targets.decrypters.length,
        already_implemented: alreadyImplemented,
        excluded: exclusions.length,
        eligible_total: allEligible.length,
        eligible_implemented: eligibleImplemented,
        eligible_remaining: allEligible.length - eligibleImplemented,
        hoster_domains_active: activeHosterDomains.size,
        decrypter_domains_active: activeDecrypterDomains.size,
        by_engine: byEngine,
    };
}

export function auditCoverage(mpvDir: string): CoverageAudit {
    const genDir = join(mpvDir, 'helpers', 'generated');
    const targets = JSON.parse(readFileSync(join(genDir, 'jd_target_list.json'), 'utf8')) as TargetList;
    const catalog = JSON.parse(readFileSync(join(genDir, 'jd_catalog.json'), 'utf8')) as PluginCatalog;
    const exclusions = JSON.parse(readFileSync(join(genDir, 'jd_exclusions.json'), 'utf8')) as ExclusionEntry[];
    const alreadyImplemented =
        targets.hosters.filter((id) => EXISTING_HOSTERS.has(id)).length +
        targets.decrypters.filter((id) => EXISTING_DECRYPTERS.has(id)).length;
    return computeAudit(targets, catalog, exclusions, alreadyImplemented);
}
