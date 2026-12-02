import { describe, expect, test } from 'bun:test';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import {
    applyKvsWorkingDomain,
    findKvsEmbedUrl,
    findKvsRealUrlOnEmbed,
    isKvsOfflineHtml,
    isKvsOfflinePath,
} from '../engines/kvs.ts';
import { parsePornEmbedHtml } from '../engines/porn_embed.ts';
import { CookieJar } from '../lib/http.ts';
import { getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { HQPORNER_REFERER } from '../plugins/decrypters/HqpornerCom.ts';
import { pornadoPornhubEmbed } from '../plugins/decrypters/PornadoCo.ts';
import { isPornvideostOffline, normalizePornvideostSource } from '../plugins/decrypters/PornvideohostCom.ts';
import { privateRecordsContentUrl } from '../plugins/decrypters/PrivateRecordsCom.ts';
import { shortsResult } from '../plugins/decrypters/SexComCrawler.ts';
import { clips4saleEmbed } from '../plugins/decrypters/SmutrComCrawler.ts';
import { allowStileProjectUrl } from '../plugins/decrypters/StileProjectComDecrypter.ts';
import { allowUnknownPornScript1Url } from '../plugins/decrypters/UnknownPornScript1Crawler.ts';
import { allowUnknownPornScript8Url } from '../plugins/decrypters/UnknownPornScript8Crawler.ts';
import { allowWatchFreeUrl } from '../plugins/decrypters/WatchFreeCom.ts';
import { allowWildPornstarsUrl } from '../plugins/decrypters/WildPornstarsComCrawler.ts';
import { fapalityContentUrl } from '../plugins/hosters/FapalityCom.ts';
import { frprnContentUrl } from '../plugins/hosters/FrprnCom.ts';
import { goodpornContentUrl } from '../plugins/hosters/GoodpornTo.ts';
import { camhubNextUrl } from '../plugins/hosters/KernelVideoSharingComCamhubCc.ts';
import { decryptOkRuSessionKey, parseOkRuMp4Urls } from '../plugins/hosters/KernelVideoSharingComThepornbangCom.ts';
import { unfashFapnadoUrl, unfurlFapnadoHtml } from '../plugins/hosters/KernelVideoSharingComV2FapnadoXxx.ts';
import { hclipsContentUrl } from '../plugins/hosters/KernelVideoSharingComV2HclipsCom.ts';
import { extractTabootubeDownloadUrl } from '../plugins/hosters/KernelVideoSharingComV2TabootubeXxx.ts';
import { fapnowIsOffline } from '../plugins/hosters/KernelVideoSharingFapnowXxx.ts';
import { extractFinevidsDirectUrl } from '../plugins/hosters/KernelVideoSharingFinevidsXxx.ts';
import {
    BASE164_ALPHABET,
    decodeMagic,
    parseMagicString,
    parsePornhitsVideoUrl,
} from '../plugins/hosters/PornhitsCom.ts';
import { parsePornktubeVideo, pornktubeId } from '../plugins/hosters/PornktuBe.ts';
import { applySexvidLanguageCookie } from '../plugins/hosters/SexvidXxx.ts';
import { extractTheyarehugeDownloadUrl, isTheyarehugeRedirectedAway } from '../plugins/hosters/TheyarehugeCom.ts';
import { extractTubewolfMovieUrl } from '../plugins/hosters/TubewolfCom.ts';
import { vxxxCroppedVideoId } from '../plugins/hosters/VxxxCom.ts';
import { WATCHMDH_EMBED_RE } from '../plugins/hosters/WatchMdhTo.ts';
import { SEXCAMS_EMBED_RE } from '../plugins/hosters/WebcamsbabeCom.ts';
import { extractXbabeSourceUrl } from '../plugins/hosters/XbabeCom.ts';
import { xcafeContentUrl } from '../plugins/hosters/XcafeCom.ts';
import { xcumContentUrl } from '../plugins/hosters/XcumCom.ts';
import { decryptPlainRendition, pickVideoFileRendition } from '../plugins/kvs_shared.ts';
import { sexComCanHandle, sexCrawlerCanHandle, sexImageOrExternal } from '../plugins/sex_com_shared.ts';

describe('JD parity h1: KVS hosters', () => {
    test('CamwhoreshdCom and CamwhoresTv offline markers match JD and not live pages', () => {
        const cwh = getPluginSpec('hoster', 'CamwhoreshdCom').offlineRegexes;
        expect(matchesOfflineSpec('<html><title>404 / Page not found</title></html>', cwh)).toBe(true);
        expect(matchesOfflineSpec('<html><title>Clip</title>video_url: "x"</html>', cwh)).toBe(false);
        const cwt = getPluginSpec('hoster', 'CamwhoresTv').offlineRegexes;
        expect(matchesOfflineSpec('<div class="x">404 / Page not found</div>', cwt)).toBe(true);
        expect(matchesOfflineSpec('<div class="x">Clip</div>', cwt)).toBe(false);
    });

    test('cross-domain /embed/<id> iframe is found when the page has no flashvars (CamwhoreshdCom.getDllink)', () => {
        const html = '<div><iframe src="https://cwtvembeds.com/embed/4242" width="640"></iframe></div>';
        expect(findKvsEmbedUrl(html, 'https://camwhoreshd.com/videos/4242/clip/')).toBe(
            'https://cwtvembeds.com/embed/4242',
        );
        expect(findKvsEmbedUrl('<iframe src="https://ads.example.test/x"></iframe>', 'https://camwhoreshd.com/')).toBe(
            undefined,
        );
    });
});

describe('JD parity h1: porn_embed decrypters', () => {
    test('BadJoJoComDecrypter: <h4>Source</h4> url= link is percent-decoded when no embeds exist', () => {
        const html =
            '<h4>Source</h4> <a href="https://www.badjojo.com/out.php?url=https%3A%2F%2Fexternal-host.test%2Fembed%2F99">Watch</a>';
        const spec = getPluginSpec('decrypter', 'BadJoJoComDecrypter');
        const res = parsePornEmbedHtml(html, 'https://badjojo.com/123/clip-title/', 'badjojo.com', spec);
        expect(res.items.map((i) => i.url)).toEqual(['https://external-host.test/embed/99']);
    });

    test('CamwhoresTvCrawler offline marker matches JD isOfflineStatic', () => {
        const spec = getPluginSpec('decrypter', 'CamwhoresTvCrawler');
        expect(matchesOfflineSpec('<p>404 / Page not found</p>', spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec('<p>Clip</p>', spec.offlineRegexes)).toBe(false);
    });
});

describe('JD parity h1: KVS offline markers and ports', () => {
    test('KVS redirect to site root or /404.php is offline (KernelVideoSharingComV2.isOfflineWebsite)', () => {
        expect(isKvsOfflinePath('https://example.test/')).toBe(true);
        expect(isKvsOfflinePath('https://example.test/404.php?x=1')).toBe(true);
        expect(isKvsOfflinePath('https://example.test/videos/1/clip/')).toBe(false);
    });

    test('CrazypornXxx and CrazypornXxxCrawler: page without /embed/<id> is offline (isOfflineStatic)', () => {
        const hoster = getPluginSpec('hoster', 'CrazypornXxx').offlineRegexes;
        const crawler = getPluginSpec('decrypter', 'CrazypornXxxCrawler').offlineRegexes;
        const noEmbed = '<html><video><source src="x.mp4"></video></html>';
        const withEmbed = '<iframe src="https://crazyporn.xxx/embed/777" width="640"></iframe>';
        expect(matchesOfflineSpec(noEmbed, hoster)).toBe(true);
        expect(matchesOfflineSpec(withEmbed, hoster)).toBe(false);
        expect(matchesOfflineSpec(noEmbed, crawler)).toBe(true);
        expect(matchesOfflineSpec(withEmbed, crawler)).toBe(false);
    });

    test('HdtubePorn: page without video_id is offline (isOfflineWebsite)', () => {
        const hd = getPluginSpec('hoster', 'HdtubePorn').offlineRegexes;
        expect(matchesOfflineSpec('<p>Not a single video</p>', hd)).toBe(true);
        expect(matchesOfflineSpec("<script>var p = { video_id: '4321', x: 1 };</script>", hd)).toBe(false);
    });

    test('DonkPartyComCrawler: "Media not found!" and the DonkParty title marker are offline', () => {
        const donk = getPluginSpec('decrypter', 'DonkPartyComCrawler').offlineRegexes;
        expect(matchesOfflineSpec('<h1>Media not found!</h1>', donk)).toBe(true);
        expect(matchesOfflineSpec('<title> free sex video - DonkParty</title>', donk)).toBe(true);
        expect(matchesOfflineSpec('<title>Some Clip</title><video></video>', donk)).toBe(false);
    });

    test('EroVideoNet: "Original URL" link and window.NMA HLS url are found when no embeds exist (EroVideoNet.decryptIt)', () => {
        const html =
            '<div><a href="https://external-host.test/clip/99" class="btn"><i class="icon"></i>Original URL</a></div>' +
            "<script>window.NMA.video.url = '/movie/hls/abc.m3u8';</script>";
        const spec = getPluginSpec('decrypter', 'EroVideoNet');
        const res = parsePornEmbedHtml(html, 'https://ero-video.net/movie/?mcd=ABC123', 'ero-video.net', spec);
        expect(res.items.map((i) => i.url)).toEqual([
            'https://external-host.test/clip/99',
            'https://ero-video.net/movie/hls/abc.m3u8',
        ]);
    });

    test('porn_embed self-hosted fallback: KVS flashvars give one direct URL (JD isSelfhosted), not the page', () => {
        const html =
            "<script>var flashvars = { video_url: 'https://cdn.test/get_file/1/abc/clip.mp4', video_url_text: '720p' };</script>";
        const res = parsePornEmbedHtml(html, 'https://deadsite.test/videos/1/clip/', 'deadsite.test', {});
        expect(res.items.map((i) => i.url)).toEqual(['https://cdn.test/get_file/1/abc/clip.mp4']);
    });

    test('FapalityCom: /embed/<id> becomes the content URL https://<host>/<id>/ (useEmbedWorkaround)', () => {
        expect(fapalityContentUrl('https://fapality.com/embed/12345')).toBe('https://fapality.com/12345/');
        expect(fapalityContentUrl('https://fapality.com/video/12345/clip/')).toBe(
            'https://fapality.com/video/12345/clip/',
        );
    });

    test('FrprnCom: every video URL is fetched via /embed/<fuid> (getContentURL)', () => {
        expect(frprnContentUrl('https://www.frprn.com/videos/999/some-title/')).toBe('https://frprn.com/embed/999');
        expect(frprnContentUrl('https://frprn.com/embed/999/')).toBe('https://frprn.com/embed/999');
    });

    test('GoodpornTo: dead goodporn.se / goodporn.to are rewritten to sincity.is (getWorkingDomain)', () => {
        expect(goodpornContentUrl('https://goodporn.to/video/1/clip/')).toBe('https://sincity.is/video/1/clip/');
        expect(goodpornContentUrl('https://www.goodporn.se/video/1/clip/')).toBe('https://sincity.is/video/1/clip/');
        expect(goodpornContentUrl('https://sincity.is/video/1/clip/')).toBe('https://sincity.is/video/1/clip/');
    });

    test('HqpornerCom: Referer header constant and the external embed link it decrypts (prepareBrowser)', () => {
        expect(HQPORNER_REFERER).toBe('https://hqporner.com/');
        const html = '<iframe src="https://external-host.test/embed/55"></iframe>';
        const res = parsePornEmbedHtml(html, 'https://hqporner.com/hdporn/123-some-title.html', 'hqporner.com', {});
        expect(res.items.map((i) => i.url)).toEqual(['https://external-host.test/embed/55']);
    });
});

describe('JD parity h1: KVS batch 2 offline markers and ports', () => {
    test('KernelVideoSharingComCamstreamsTv: page without /embed/<id> is offline (isOfflineWebsite)', () => {
        const cs = getPluginSpec('hoster', 'KernelVideoSharingComCamstreamsTv').offlineRegexes;
        expect(matchesOfflineSpec('<video><source src="x.mp4"></video>', cs)).toBe(true);
        expect(matchesOfflineSpec('<iframe src="https://camstreams.tv/embed/88"></iframe>', cs)).toBe(false);
    });

    test('KernelVideoSharingComV2NudeyogaNet: contact page is offline, player pages are not (isOfflineWebsite)', () => {
        const ny = getPluginSpec('hoster', 'KernelVideoSharingComV2NudeyogaNet').offlineRegexes;
        expect(matchesOfflineSpec('<h1>Contact</h1><p>Write to us</p>', ny)).toBe(true);
        expect(matchesOfflineSpec("<script>params['video_id'] = 5;</script>", ny)).toBe(false);
        expect(matchesOfflineSpec('<script>var p = { video_id: 5 };</script>', ny)).toBe(false);
        expect(matchesOfflineSpec('<iframe src="https://nudeyoga.net/embed/77"></iframe>', ny)).toBe(false);
    });

    test('KernelVideoSharingComCamhubCc: self-embed link, then iframe, then KVS flashvars (getDllink)', () => {
        const page = 'https://camhub.cc/de/videos/738936/some-title/';
        expect(camhubNextUrl('<a href="/de/embed/738936">watch</a>', page)).toBe('https://camhub.cc/de/embed/738936');
        expect(camhubNextUrl('<iframe src="https://camhub.world/embed/5" width="640"></iframe>', page)).toBe(
            'https://camhub.world/embed/5',
        );
        const flashvars =
            "<script>var flashvars = { video_url: 'https://cdn.test/get_file/1/abc/clip.mp4', video_url_text: '720p' };</script>";
        expect(camhubNextUrl(flashvars, page)).toBeUndefined();
    });

    test('KernelVideoSharingComThepornbangCom: ok.ru session key decrypts (PBKDF2-SHA512 + AES-256-CBC) and mp4 ranking', () => {
        const salt = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
        const iv = Buffer.from('0102030405060708090a0b0c0d0e0f10', 'hex');
        const cipher = createCipheriv('aes-256-cbc', pbkdf2Sync('pass-1', salt, 1000, 32, 'sha512'), iv);
        const ct = Buffer.concat([cipher.update('session-abc', 'utf8'), cipher.final()]).toString('base64');
        const box = Buffer.from(
            JSON.stringify({ salt: salt.toString('hex'), iv: iv.toString('hex'), ciphertext: ct, iterations: 1000 }),
        ).toString('base64');
        expect(decryptOkRuSessionKey(box, 'pass-1')).toBe('session-abc');
        const xml = '<r><url_low>https://cdn.test/360.mp4</url_low><url_high>https://cdn.test/720.mp4</url_high></r>';
        expect(parseOkRuMp4Urls(xml)).toEqual([
            { height: 720, url: 'https://cdn.test/720.mp4' },
            { height: 360, url: 'https://cdn.test/360.mp4' },
        ]);
    });

    test('KernelVideoSharingComV2TabootubeXxx: the last download-link data-href is the stream (getDllink)', () => {
        const html =
            '<a class="download-link" data-href="https://cdn.test/low.mp4">Low</a>' +
            '<a class="download-link" data-href="https://cdn.test/high.mp4">High</a>';
        expect(extractTabootubeDownloadUrl(html)).toBe('https://cdn.test/high.mp4');
        expect(extractTabootubeDownloadUrl('<p>no links</p>')).toBeUndefined();
    });

    test('KernelVideoSharingComV2FapnadoXxx: unfurl segment unshuffle (decrypt_url), all-ones magic on "abcd" gives "bcda"', () => {
        expect(unfashFapnadoUrl('https://x.test/get_file/1/abcd/clip.mp4', '1'.repeat(32))).toBe(
            'https://x.test/get_file/1/bcda/clip.mp4',
        );
    });

    test('KernelVideoSharingComV2HclipsCom: /embed/<fuid> becomes https://<host>/videos/dummystring-<fuid> (embed workaround)', () => {
        expect(hclipsContentUrl('https://hclips.com/embed/123')).toBe('https://hclips.com/videos/dummystring-123');
        expect(hclipsContentUrl('https://hclips.com/videos/123/clip-x/')).toBe('https://hclips.com/videos/123/clip-x/');
    });

    test('KernelVideoSharingFapnowXxx: page without the requested video id is offline (isOfflineWebsite)', () => {
        expect(fapnowIsOffline('https://fapnow.xxx/videos/12790/fun-with-latex/', '<p>id 12790</p>')).toBe(false);
        expect(fapnowIsOffline('https://fapnow.xxx/videos/12790/fun-with-latex/', '<p>other clip 999</p>')).toBe(true);
        expect(fapnowIsOffline('https://fapnow.xxx/', '<p>12790</p>')).toBe(true);
    });

    test('KernelVideoSharingFinevidsXxx: src: and <source> stream before KVS flashvars (getDllink)', () => {
        expect(extractFinevidsDirectUrl("<script>player({ src: 'https://cdn.test/v/clip.mp4' })</script>")).toBe(
            'https://cdn.test/v/clip.mp4',
        );
        expect(extractFinevidsDirectUrl('<source src="https://cdn.test/s.mp4" type="video/mp4">')).toBe(
            'https://cdn.test/s.mp4',
        );
        expect(extractFinevidsDirectUrl('<p>none</p>')).toBeUndefined();
    });

    test('KVS API renditions: "||token" swaps the get_file prefix, crypted renditions skipped, best height wins', () => {
        expect(decryptPlainRendition(`https://cdn.test/get_file/1/${'a'.repeat(32)}/c.mp4/||/get_file/1/tok/`)).toBe(
            'https://cdn.test/get_file/1/tok/c.mp4/',
        );
        expect(decryptPlainRendition('function/0/https://x.test/y')).toBeUndefined();
        const renditions = [
            { format: '_sd.mp4', video_url: 'https://cdn.test/sd.mp4' },
            { format: '_hd.mp4', video_url: 'https://cdn.test/hd.mp4' },
            { format: '_fhd.mp4', video_url: 'function/0/https://x.test/y' },
        ];
        expect(pickVideoFileRendition(renditions)).toEqual({ url: 'https://cdn.test/hd.mp4', height: 720 });
        expect(pickVideoFileRendition({ error: 1, code: 'private_video' })).toBeUndefined();
    });

    test('KernelVideoSharingComV2FapnadoXxx: every unfurl("...") value in the page is unshuffled before the KVS parse', () => {
        const page = `<script>var a = '${'1'.repeat(32)}';unfurl("https://x.test/get_file/1/abcd/clip.mp4");</script>`;
        expect(unfurlFapnadoHtml(page, 'fapnado.xxx')).toContain('https://x.test/get_file/1/bcda/clip.mp4');
    });
});

describe('JD parity (batch 3): KVS getDllink overrides, dead domains, embeds and PornadoCo', () => {
    test('KernelVideoSharingNudogramCom.getDllink: <source type="video/mp4"> is used before flashvars', () => {
        const regexes = getPluginSpec('hoster', 'KernelVideoSharingNudogramCom').regexes;
        const page = '<video><source src="https://cdn.test/n/clip.mp4" type="video/mp4"></video>';
        const flashvars = "<script>video_url: 'https://cdn.test/n/low.mp4'</script>";
        expect(runSpecRegexes(page + flashvars, regexes, 'https://nudogram.com/videos/1/clip/')[0]).toBe(
            'https://cdn.test/n/clip.mp4',
        );
        expect(runSpecRegexes(flashvars, regexes, 'https://nudogram.com/videos/1/clip/')).toEqual([]);
    });

    test('MilffoxCom.getDllink: video_alt_url is used only when video_alt_url_hd is 1 (either order)', () => {
        const regexes = getPluginSpec('hoster', 'MilffoxCom').regexes;
        const base = 'https://milffox.com/porn-movies/clip/';
        const hdFirst = "video_alt_url: 'https://cdn.test/m/hd.mp4', video_alt_url_hd: '1'";
        const hdLast = "video_alt_url_hd: '1', video_alt_url: 'https://cdn.test/m/hd2.mp4'";
        expect(runSpecRegexes(hdFirst, regexes, base)).toEqual(['https://cdn.test/m/hd.mp4']);
        expect(runSpecRegexes(hdLast, regexes, base)).toEqual(['https://cdn.test/m/hd2.mp4']);
        expect(runSpecRegexes("video_alt_url: 'https://cdn.test/m/alt.mp4'", regexes, base)).toEqual([]);
    });

    test('PervclipsCom.getDllink: HTML-decoded mp4?download=1 link wins over video_url', () => {
        const regexes = getPluginSpec('hoster', 'PervclipsCom').regexes;
        const base = 'https://pervclips.com/tube/videos/clip/';
        const download = '<a href="#">"https://cdn.test/p/clip.mp4?download=1&amp;t=9"</a>';
        const stream = "<script>video_url: 'https://cdn.test/p/s.mp4'</script>";
        expect(runSpecRegexes(download + stream, regexes, base)[0]).toBe('https://cdn.test/p/clip.mp4?download=1&t=9');
        expect(runSpecRegexes(stream, regexes, base)).toEqual(['https://cdn.test/p/s.mp4']);
    });

    test('MrdeepfakesCom.isOfflineWebsite and the KVS base offline markers (isOfflineWebsite)', () => {
        const mrd = getPluginSpec('hoster', 'MrdeepfakesCom').offlineRegexes;
        expect(matchesOfflineSpec('<div class="message">Video deleted</div>', mrd)).toBe(true);
        expect(matchesOfflineSpec('<video src="x.mp4"></video>', mrd)).toBe(false);
        expect(isKvsOfflineHtml('<h2>This video no longer exists</h2>')).toBe(true);
        expect(isKvsOfflineHtml("<script>location.href = '/404.php'</script>")).toBe(true);
        expect(isKvsOfflineHtml('<title>Clip</title><script>video_url: "x"</script>')).toBe(false);
    });

    test('dead domains are fetched from the main domain (JD getWorkingDomain)', () => {
        const pornado = { deadDomains: ['private-shows.net'], mainDomain: 'pornado.xxx' };
        expect(applyKvsWorkingDomain('https://www.private-shows.net/videos/12/clip/', pornado)).toBe(
            'https://pornado.xxx/videos/12/clip/',
        );
        expect(applyKvsWorkingDomain('https://pornado.xxx/videos/12/clip/', pornado)).toBe(
            'https://pornado.xxx/videos/12/clip/',
        );
        const mamba = { deadDomains: ['x.huyamba.mobi'], mainDomain: 'vip.huyamba.mobi' };
        expect(applyKvsWorkingDomain('https://x.huyamba.mobi/video/7/', mamba)).toBe(
            'https://vip.huyamba.mobi/video/7/',
        );
    });

    test('embed URL: real content page from video_alt_url redirect or a FUID-matching link (findRealVideoURLOnEmbedPage)', () => {
        const embed = 'https://ok.test/embed/123';
        expect(
            findKvsRealUrlOnEmbed(
                "<script>video_alt_url_redirect: '1', video_alt_url: 'https://ok.test/video/123/clip-title/'</script>",
                embed,
            ),
        ).toBe('https://ok.test/video/123/clip-title/');
        expect(
            findKvsRealUrlOnEmbed(
                '<a href="https://ok.test/videos/123/clip-title/">a</a> <a href="https://ok.test/videos/999/other/">b</a>',
                embed,
            ),
        ).toBe('https://ok.test/videos/123/clip-title/');
        expect(findKvsRealUrlOnEmbed('<a href="https://ok.test/videos/999/other/">b</a>', embed)).toBeUndefined();
    });

    test('PornadoCo.decryptIt: ph<hex> id without d is the PornHub embed, other links use the embed parser', () => {
        expect(pornadoPornhubEmbed('https://pornado.co/video?id=ph5a1b2c3')).toBe(
            'https://www.pornhub.com/embed/ph5a1b2c3',
        );
        expect(pornadoPornhubEmbed('https://pornado.co/video?id=ph5a1b2c3&d=clip')).toBeUndefined();
        expect(pornadoPornhubEmbed('https://pornado.co/video?id=abc123')).toBeUndefined();
    });
});

/** Test-side encoder for the JD base164 alphabet (ASCII input only). */
function base164Encode(text: string): string {
    const bytes = Buffer.from(text, 'utf8');
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i] ?? 0;
        const b1 = bytes[i + 1];
        const b2 = bytes[i + 2];
        const c0 = b0 >> 2;
        const c1 = ((b0 & 3) << 4) | ((b1 ?? 0) >> 4);
        const c2 = (((b1 ?? 0) & 15) << 2) | ((b2 ?? 0) >> 6);
        const c3 = (b2 ?? 0) & 63;
        out +=
            BASE164_ALPHABET[c0] +
            BASE164_ALPHABET[c1] +
            (b1 === undefined ? '~' : BASE164_ALPHABET[c2]) +
            (b2 === undefined ? '~' : BASE164_ALPHABET[c3]);
    }
    return out;
}

/** Page JSON is ASCII: the Cyrillic alphabet letters of an inner base164 string travel as escapes. */
function asciiJson(value: unknown): string {
    const bs = String.fromCharCode(92);
    return JSON.stringify(value).replace(/[^ -~]/g, (c) => `${bs}u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

describe('JD parity h1: batch 4 KVS hosters and porn_embed decrypters', () => {
    test('PornhitsCom.getDllink: base164 quality list, _hq.mp4 entry decoded without running page JS', () => {
        expect(decodeMagic(base164Encode('a+b=c/d?'))).toBe('a+b=c/d?');
        const qualities = asciiJson([
            { format: '_sd.mp4', video_url: base164Encode('https://cdn.example.test/sd.mp4') },
            { format: '_hq.mp4', video_url: base164Encode('https://cdn.example.test/hq.mp4') },
        ]);
        const magic = base164Encode(qualities);
        const page = `<script>player({}); invideo_class}}}, '${magic}', null);</script>`;
        expect(parseMagicString(page)).toBe(magic);
        expect(parsePornhitsVideoUrl(page)).toBe('https://cdn.example.test/hq.mp4');
        const fallback = `<script>x('${magic}', null);} else {setTimeout(f, 1);</script>`;
        expect(parsePornhitsVideoUrl(fallback)).toBe('https://cdn.example.test/hq.mp4');
        const noHq = base164Encode(
            asciiJson([{ format: '_sd.mp4', video_url: base164Encode('https://x.test/sd.mp4') }]),
        );
        expect(parsePornhitsVideoUrl(`invideo_class}}}, '${noHq}'`)).toBeUndefined();
        expect(parsePornhitsVideoUrl('<html>no player</html>')).toBeUndefined();
    });

    test('PornktuBe.getDllink: highest data-c quality, vstor URL built from the ;-separated fields', () => {
        expect(pornktubeId('https://www.pornktube.com/view/55123/some-title/')).toBe('55123');
        const html = [
            '<div data-n="s7"></div>',
            '<a data-c="a;720p;b;c;55123;1700000001;KEY720">',
            '<a data-c="a;1080p;b;c;55123;1700000002;KEY1080">',
        ].join('\n');
        expect(parsePornktubeVideo(html, '55123')).toBe(
            'https://s7.vstor.top/whpvid/1700000002/KEY1080/55000/55123/55123_1080p.mp4',
        );
        const only720 = '<div data-n="s7"></div><a data-c="a;720p;b;c;55123;1700000001;KEY720">';
        expect(parsePornktubeVideo(only720, '55123')).toBe(
            'https://s7.vstor.top/whpvid/1700000001/KEY720/55000/55123/55123.mp4',
        );
        expect(parsePornktubeVideo('<a data-c="a;720p;b;c;1;2;3">', '1')).toBeUndefined();
    });

    test('SexvidXxx.createNewBrowserInstance: redirect_to_lang cookie is www.<host>', () => {
        const jar = new CookieJar();
        applySexvidLanguageCookie(jar, 'sexvid.xxx');
        expect(jar.get('redirect_to_lang')).toBe('www.sexvid.xxx');
    });

    test('PornvideohostCom: placeholder embeds are cleaned and the empty-embed page is offline', () => {
        const page = 'https://pornvideost.com/video/clip-one';
        const html =
            '<iframe src="https://pornvideost.com/embed/#"></iframe><iframe src="https://player.example.test/embed/777"></iframe>';
        const { items } = parsePornEmbedHtml(normalizePornvideostSource(html), page, 'pornvideost.com');
        expect(items.map((i) => i.url)).toEqual(['https://player.example.test/embed/777']);
        expect(isPornvideostOffline(page, '<iframe src="https://pornvideost.com/embed//"></iframe>')).toBe(true);
        expect(isPornvideostOffline('https://pornvideost.com/404.php', html)).toBe(true);
        expect(isPornvideostOffline(page, html)).toBe(false);
    });

    test('PrivateRecordsCom: dead webcamvau.com maps to the main host; get_file player is the self-hosted source', () => {
        expect(privateRecordsContentUrl('https://webcamvau.com/videos/12-clip.html')).toBe(
            'https://privaterecords.life/videos/12-clip.html',
        );
        expect(privateRecordsContentUrl('https://privaterecords.life/videos/12-clip.html')).toBe(
            'https://privaterecords.life/videos/12-clip.html',
        );
        const html =
            "<script>var flashvars = { video_url : 'https://cdn.example.test/get_file/1/ab/12.mp4/' };</script>";
        const { items } = parsePornEmbedHtml(
            html,
            'https://privaterecords.life/videos/12-clip.html',
            'privaterecords.life',
            getPluginSpec('decrypter', 'PrivateRecordsCom'),
        );
        expect(items.map((i) => i.url)).toEqual(['https://cdn.example.test/get_file/1/ab/12.mp4/']);
    });

    test('PornozavrNetCrawler: self-hosted source is the og:video:url (JD PornozavrNet.findDirecturl)', () => {
        const html = '<meta property="og:video:url" content="https://cdn.example.test/v/12.mp4">';
        expect(
            runSpecRegexes(
                html,
                getPluginSpec('decrypter', 'PornozavrNetCrawler').regexes,
                'https://pornozavr.net/video-12-clip.html',
            ),
        ).toEqual(['https://cdn.example.test/v/12.mp4']);
    });

    test('SmutrComCrawler: a clips4sale embed marks the clip premium-only', () => {
        expect(clips4saleEmbed('<iframe src="https://embed.clips4sale.com/clip/4242"></iframe>')).toBe(
            'https://embed.clips4sale.com/clip/4242',
        );
        expect(clips4saleEmbed('<p>free clip</p>')).toBeUndefined();
    });

    test('sex.com: SexCom owns video, profile, pin and picture URLs; shorts belong to SexComCrawler', () => {
        expect(sexComCanHandle('https://www.sex.com/video/123/some-clip')).toBe(true);
        expect(sexComCanHandle('https://sex.com/user/anna/board/')).toBe(true);
        expect(sexComCanHandle('https://sex.com/shorts/creator/video/slug')).toBe(false);
        expect(sexCrawlerCanHandle('https://sex.com/shorts/creator/video/slug')).toBe(true);
        expect(sexCrawlerCanHandle('https://example.com/video/123')).toBe(false);
    });

    test('sex.com pin pages: external From link first, else the full-size image named after the title', () => {
        const base = 'https://sex.com/pin/1-x/';
        expect(
            sexImageOrExternal({
                status: 200,
                url: base,
                html: '<div class="from">From <a rel="nofollow" href="https://ext.example.test/page">x</a>',
            }),
        ).toEqual([{ url: 'https://ext.example.test/page', referer: base }]);
        expect(
            sexImageOrExternal({
                status: 200,
                url: base,
                html: '<title>Nice Pic | Sex.com</title><link rel="image_src" href="https://img.example.test/p/1.jpg">',
            }),
        ).toEqual([
            {
                url: 'https://img.example.test/p/1.jpg',
                name: 'Nice Pic.jpg',
                referer: base,
                headers: { Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8' },
            },
        ]);
    });

    test('SexComCrawler shorts JSON: non-blurred sources win, blurred is the fallback, subscriptions need an account', () => {
        const pageUrl = 'https://sex.com/shorts/creator/video/my-clip';
        expect(
            shortsResult(
                {
                    media: {
                        sources: [
                            { fullPath: '/cdn/a/blurred-1.mp4' },
                            { fullPath: 'https://cdn.example.test/a/clip.mp4' },
                        ],
                    },
                },
                pageUrl,
                'my clip',
            ),
        ).toEqual({
            success: true,
            items: [{ url: 'https://cdn.example.test/a/clip.mp4', name: 'my clip.mp4', referer: pageUrl }],
        });
        expect(
            shortsResult(
                { media: { sources: [{ fullPath: 'https://cdn.example.test/x_blurred.mp4' }] } },
                pageUrl,
                't',
            ),
        ).toEqual({
            success: true,
            items: [{ url: 'https://cdn.example.test/x_blurred.mp4', name: 't_blurred.mp4', referer: pageUrl }],
        });
        expect(shortsResult({ media: { subscriptionRequired: true } }, pageUrl, 't')).toMatchObject({
            success: false,
            auth_required: true,
        });
    });
});

describe('JD parity h1: batch 5 KVS hosters and porn_embed decrypters', () => {
    test('VeryfreepornCom: js redirect to /404.php is offline in both quote styles, a live page is not', () => {
        const offline = getPluginSpec('hoster', 'VeryfreepornCom').offlineRegexes;
        expect(matchesOfflineSpec("<script>location.href = '/404.php';</script>", offline)).toBe(true);
        expect(matchesOfflineSpec('<script>location.href = "/404.php";</script>', offline)).toBe(true);
        expect(matchesOfflineSpec('<video src="x"></video>', offline)).toBe(false);
    });

    test('TheyarehugeCom: official 720p download link is decoded, a redirect to another video is offline', () => {
        const html = '<a href="https://cdn.example.test/v/clip.mp4?download=true&amp;q=720p">Download</a>';
        expect(extractTheyarehugeDownloadUrl(html)).toBe('https://cdn.example.test/v/clip.mp4?download=true&q=720p');
        expect(extractTheyarehugeDownloadUrl('<a href="https://cdn.example.test/clip.mp4?download=true&q=480p">')).toBe(
            undefined,
        );
        expect(
            isTheyarehugeRedirectedAway('https://theyarehuge.com/v/my-clip/', 'https://theyarehuge.com/v/other-clip/'),
        ).toBe(true);
        expect(
            isTheyarehugeRedirectedAway('https://theyarehuge.com/v/my-clip/', 'https://www.theyarehuge.com/v/my-clip/'),
        ).toBe(false);
        expect(isTheyarehugeRedirectedAway('https://theyarehuge.com/embed/123', 'https://theyarehuge.com/')).toBe(
            false,
        );
    });

    test('TubewolfCom: an embed page links to its movie page (JD findRealVideoURLOnEmbedPage)', () => {
        const html = '<div id="video-textblock">\n  <a href="https://tubewolf.com/movies/some-clip/">Some clip</a>';
        expect(extractTubewolfMovieUrl(html)).toBe('https://tubewolf.com/movies/some-clip/');
        expect(extractTubewolfMovieUrl('<div id="video-textblock">no link</div>')).toBeUndefined();
    });

    test('VxxxCom: the API id is the video id with its last three digits set to 000', () => {
        expect(vxxxCroppedVideoId('1234567')).toBe('1234000');
        expect(vxxxCroppedVideoId('123')).toBeUndefined();
    });

    test('WatchMdhTo and WebcamsbabeCom: the embed the JD regexes pick up', () => {
        expect(WATCHMDH_EMBED_RE.exec('<iframe src="https://fyxxr.to/embed/555" allowfullscreen>')?.[1]).toBe(
            'https://fyxxr.to/embed/555',
        );
        expect(
            SEXCAMS_EMBED_RE.exec('<iframe width="640" src="https://www.sexcams-24.com/embed/777"></iframe>')?.[1],
        ).toBe('https://www.sexcams-24.com/embed/777');
        expect(SEXCAMS_EMBED_RE.exec('<iframe src="https://ads.example.test/embed/1"></iframe>')).toBeNull();
    });

    test('XbabeCom: the highest source type="video/mp4" wins, a source without a height is skipped', () => {
        const html = [
            '<source src="https://cdn.example.test/a/360p.mp4" type="video/mp4" title="360p">',
            '<source src="https://cdn.example.test/a/1080p.mp4" type="video/mp4" title="1080p">',
            '<source src="https://cdn.example.test/a/preview.mp4" type="video/mp4">',
        ].join('\n');
        expect(extractXbabeSourceUrl(html)).toBe('https://cdn.example.test/a/1080p.mp4');
        expect(
            extractXbabeSourceUrl('<video><source src="https://cdn.example.test/a/x.mp4" type="video/mp4"></video>'),
        ).toBeUndefined();
    });

    test('XcafeCom and XcumCom: /embed/<fuid> is run on the content page (JD useEmbedWorkaround)', () => {
        expect(xcafeContentUrl('https://xcafe.com/embed/12345')).toBe('https://xcafe.com/12345/');
        expect(xcafeContentUrl('https://xcafe.com/12345')).toBe('https://xcafe.com/12345');
        expect(xcumContentUrl('https://xcum.com/embed/12345/')).toBe('https://xcum.com/v/12345/');
    });

    test('WatchFreeCom: 404 Not Found and Page not found markers are offline (JD isOffline)', () => {
        const offline = getPluginSpec('decrypter', 'WatchFreeCom').offlineRegexes;
        expect(matchesOfflineSpec('<h1>404 Not Found</h1>', offline)).toBe(true);
        expect(matchesOfflineSpec('<title>Page not found</title>', offline)).toBe(true);
        expect(matchesOfflineSpec('<iframe src="https://ext.test/embed/1"></iframe>', offline)).toBe(false);
    });

    test('porn_embed allowResult ports: own player and own video pages are dropped, external embeds are kept', () => {
        const html = [
            '<iframe src="https://pornrabbit.com/embed/9"></iframe>',
            '<iframe src="https://external-host.test/embed/99"></iframe>',
        ].join('\n');
        const page = 'https://pornrabbit.com/video/some-clip-1.html';
        const items = parsePornEmbedHtml(html, page, 'pornrabbit.com', {}, { allow: allowStileProjectUrl }).items;
        expect(items.map((i) => i.url)).toEqual(['https://external-host.test/embed/99']);
        expect(allowStileProjectUrl('https://pornrabbit.com/videos/12/some-clip/')).toBe(false);
        expect(allowUnknownPornScript1Url('https://vidxporn.com/video/a-12.html')).toBe(false);
        expect(allowUnknownPornScript8Url('https://xnhub.com/video/a-b-12.html')).toBe(false);
        expect(allowWatchFreeUrl('https://watchfree.com/video/a-12.html')).toBe(false);
        expect(allowWildPornstarsUrl('https://wild-pornstars.com/embed/1')).toBe(false);
        expect(allowWildPornstarsUrl('https://wild-pornstars.com/videos/12/a-b/')).toBe(false);
        expect(allowWatchFreeUrl('https://external-host.test/embed/1')).toBe(true);
    });

    test('XfreehdCom: HD <img title="HD"> beats SD (JD getDllink default), SD is used when HD is missing', () => {
        const spec = getPluginSpec('hoster', 'XfreehdCom');
        const page = 'https://www.xfreehd.com/video/1/a';
        const both = [
            '<img src="https://cdn.example.test/t/sd.mp4" title="SD" alt="" />',
            '<img src="https://cdn.example.test/t/hd.mp4" title="HD" alt="" />',
        ].join('\n');
        expect(runSpecRegexes(both, spec.regexes, page)[0]).toBe('https://cdn.example.test/t/hd.mp4');
        const sdOnly = '<img src="https://cdn.example.test/t/sd.mp4" title="SD" alt="" />';
        expect(runSpecRegexes(sdOnly, spec.regexes, page)).toEqual(['https://cdn.example.test/t/sd.mp4']);
        expect(matchesOfflineSpec('<p>This Video Is No Longer Available</p>', spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec(both, spec.offlineRegexes)).toBe(false);
    });

    test('XxxsexzooCom: <source type="video/mp4"> is picked, webm sources are skipped (JD getDllink)', () => {
        const spec = getPluginSpec('hoster', 'XxxsexzooCom');
        const html = [
            '<source src="https://cdn.example.test/v/a.webm" type="video/webm">',
            '<source src="https://cdn.example.test/v/a.mp4" type="video/mp4">',
        ].join('\n');
        expect(runSpecRegexes(html, spec.regexes, 'https://xxxsexzoo.com/a/1')).toEqual([
            'https://cdn.example.test/v/a.mp4',
        ]);
    });

    test('XxxBunkerCom decrypter: selfhosted <source type="video/mp4"> wins over a preview <video> (JD isSelfhosted)', () => {
        const html = [
            '<video src="https://cdn.example.test/p/preview.mp4"></video>',
            '<source src="https://cdn.example.test/p/full.mp4" type="video/mp4">',
        ].join('\n');
        const { items } = parsePornEmbedHtml(
            html,
            'https://xxxbunker.com/some-clip',
            'xxxbunker.com',
            getPluginSpec('decrypter', 'XxxBunkerCom'),
        );
        expect(items.map((i) => i.url)).toEqual(['https://cdn.example.test/p/full.mp4']);
    });
});
