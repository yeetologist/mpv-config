import type { ResolverResult } from './deadline.ts';
import type { CookieJar } from './http.ts';

export interface ResolverHeaders extends Record<string, string> {
    Authorization?: string;
    Cookie?: string;
    Range?: string;
    Referer?: string;
    referer?: string;
}
export interface PluginFlags {
    isVideohosterEmbed?: boolean;
    isVideohoster_enforce_video_filename?: boolean;
    isVideohosterMultiQuality?: boolean;
    isVideohosterEmbedHTML?: boolean;
    supports_availablecheck_alt?: boolean;
    useAPI?: boolean;
    hasCaptcha?: boolean;
    isEmbed?: boolean;
    supports_availablecheck_filename_abuse?: boolean;
    waitSeconds?: number;
}

export type EngineType =
    | 'xfs'
    | 'kvs'
    | 'yetishare'
    | 'porn_embed'
    | 'adlinkfly'
    | 'k2s'
    | 'turbobit'
    | 'videofc2'
    | 'http_dir_index'
    | 'safelinking'
    | 'evilangel'
    | 'jd_video_spec'
    | 'jd_file_spec'
    | 'jd_folder_spec'
    | 'jd_redirector_spec'
    | 'standalone';

export interface PluginSpec {
    regexes?: string[];
    offlineRegexes?: string[];
    apiUrls?: string[];
    jsonKeys?: string[];
    formMatch?: string;
    paginationRegex?: string;
    followsRedirect?: boolean;
    usesHttpLinks?: boolean;
    cookieLoginOnly?: boolean;
    hasCaptcha?: boolean;
    isAudio?: boolean;
    _jd?: string;
}

export interface PluginCatalogEntry {
    id: string;
    kind: 'hoster' | 'decrypter';
    engine: EngineType;
    modulePath?: string;
    implemented: boolean;
    domains: string[];
    deadDomains: string[];
    mainDomain?: string;
    urlPattern?: string;
    flags?: PluginFlags;
}

export interface PluginCatalog {
    generated_at: string;
    hosters: Record<string, PluginCatalogEntry>;
    decrypters: Record<string, PluginCatalogEntry>;
    domainToHoster: Record<string, string>;
    domainToDecrypter: Record<string, string>;
}

export interface PluginContext {
    url: string;
    host: string;
    jar: CookieJar;
    entry: PluginCatalogEntry;
    hop: number;
    signal?: AbortSignal;
}

export interface HosterResult extends ResolverResult {
    success: boolean;
    url?: string;
    name?: string;
    referer?: string;
    headers?: ResolverHeaders;
    error?: string;
    password_required?: boolean;
    captcha_required?: boolean;
    auth_required?: boolean;
    handoff_ytdl?: boolean;
}

export interface CrawlItem {
    url: string;
    name?: string;
    headers?: ResolverHeaders;
    referer?: string;
}

export interface DecrypterResult extends ResolverResult {
    success: boolean;
    items?: CrawlItem[];
    title?: string;
    url?: string;
    name?: string;
    referer?: string;
    headers?: ResolverHeaders;
    playlist_file?: string;
    files?: CrawlItem[];
    is_folder?: boolean;
    count?: number;
    handoff_ytdl?: boolean;
    error?: string;
    password_required?: boolean;
    captcha_required?: boolean;
    auth_required?: boolean;
}

export interface HosterPlugin {
    resolve(ctx: PluginContext): Promise<HosterResult>;
}

export interface DecrypterPlugin {
    crawl(ctx: PluginContext): Promise<DecrypterResult>;
}
