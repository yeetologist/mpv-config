import { describe, expect, test } from 'bun:test';
import { CookieJar, DEFAULT_USER_AGENT } from '../lib/http.ts';
import { loadPluginSpecs, matchesOfflineSpec } from '../lib/spec_loader.ts';
import { extractAniStreamSources, pickAniStreamUrl } from '../plugins/hosters/AniStreamCom.ts';
import {
    applyHotlinkAntiBot,
    extractHotlinkDirectLink,
    getHotlinkJHash,
    requiresHotlinkAntiBot,
} from '../plugins/hosters/HotlinkCc.ts';
import { normalizeLarhuUrl } from '../plugins/hosters/LarhuCom.ts';
import {
    a,
    buildArray,
    decodeVeevPlayerSource,
    extractVeevFileCode,
    extractVeevToken,
    L,
    p,
    R,
    T,
} from '../plugins/hosters/VeevTo.ts';
import { buildVinovoStreamUrl, extractVinovoConfig, extractVinovoFuid } from '../plugins/hosters/VinovoTo.ts';
import { normalizeWorldBytezUrl } from '../plugins/hosters/WorldBytezCom.ts';
import { normalizeYouWatchUrl } from '../plugins/hosters/YouWatchOrg.ts';

/**
 * Static parity checks for batch B: JD hoster overrides in
 * `helpers/spec_overrides/xfs_yetishare.json` are shaped after each plugin's
 * `isOffline()` markers, and the AniStreamCom port mirrors JD's base64 playlist fallback.
 * HotlinkCc and LarhuCom ports cover JD's anti-bot cookie bootstrap and /play.php embed rewrite.
 */
describe('xfs_yetishare overrides', () => {
    const samples: Record<string, { offline: string; online: string }> = {
        'hoster:AniStreamCom': {
            offline: '<div class="alert">File deleted</div>',
            online: '<video><source src="https://cdn.ani-stream.com/720.mp4"></video>',
        },
        'hoster:BigwarpIo': {
            offline: '<form><input type="hidden" name="file_code" value=""></form>',
            online: '<video><source src="https://cdn.bigwarp.pro/720.mp4"></video>',
        },
        'hoster:CloudvideoTv': {
            offline: '<h1 class="error-title"> 404</h1>',
            online: '<video><source src="https://cdn.cloudvideo.tv/720.mp4"></video>',
        },
        'hoster:FilelionsTo': {
            offline: '<div>File is no longer available</div>',
            online: '<video><source src="https://cdn.filelions.to/720.mp4"></video>',
        },
        'hoster:GounlimitedTo': {
            offline: '<title>Watch 404 not found</title>',
            online: '<video><source src="https://cdn.gounlimited.to/720.mp4"></video>',
        },
        'hoster:HighstreamTv': {
            offline: '<div>File is no longer available</div>',
            online: '<video><source src="https://cdn.highstream.tv/720.mp4"></video>',
        },
        'hoster:SendCm': {
            offline: "<div>The file you were looking for doesn't exist</div>",
            online: '<video><source src="https://cdn.send.now/720.mp4"></video>',
        },
        'hoster:SendNow': {
            offline: "<div>The file you were looking for doesn't exist</div>",
            online: '<video><source src="https://cdn.send.now/720.mp4"></video>',
        },
        'hoster:Streama2zCom': {
            offline: '<div>Download disabled!</div>',
            online: '<video><source src="https://cdn.streama2z.com/720.mp4"></video>',
        },
        'hoster:StreamhideCom': {
            offline: '<div>Video temporarily not available</div>',
            online: '<video><source src="https://cdn.streamhide.to/720.mp4"></video>',
        },
    };

    const specs = loadPluginSpecs();

    for (const [key, sample] of Object.entries(samples)) {
        test(`${key} offline markers match JD isOffline()`, () => {
            const spec = specs[key];
            expect(spec?._jd).toMatch(/^hoster\/[A-Za-z0-9]+\.java:\d+-\d+$/);
            expect(matchesOfflineSpec(sample.offline, spec?.offlineRegexes)).toBe(true);
            expect(matchesOfflineSpec(sample.online, spec?.offlineRegexes)).toBe(false);
        });
    }
});

describe('AniStreamCom port', () => {
    function page(payload: unknown): string {
        const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
        return `<html><body><script src="data:text/javascript;base64,${b64}"></script></body></html>`;
    }

    test('decodes base64 playlist[0].sources and prefers best MP4 over HLS', () => {
        const html = page({
            playlist: [
                {
                    sources: [
                        { src: 'https://cdn.ani-stream.com/360.mp4', res: 360 },
                        { src: 'https://cdn.ani-stream.com/1080.mp4', res: '1080' },
                        { src: 'https://cdn.ani-stream.com/hls/master.m3u8', res: 0 },
                    ],
                },
            ],
        });
        const sources = extractAniStreamSources(html, 'https://ani-stream.com/embed-abc123def456.html');
        expect(sources).toHaveLength(3);
        expect(pickAniStreamUrl(sources)).toBe('https://cdn.ani-stream.com/1080.mp4');
    });

    test('falls back to HLS master when only streams are listed', () => {
        const html = page({
            playlist: [{ sources: [{ src: 'https://cdn.ani-stream.com/hls/master.m3u8', res: 0 }] }],
        });
        const sources = extractAniStreamSources(html, 'https://ani-stream.com/embed-abc123def456.html');
        expect(pickAniStreamUrl(sources)).toBe('https://cdn.ani-stream.com/hls/master.m3u8');
    });

    test('returns nothing when the page has no base64 playlist', () => {
        expect(extractAniStreamSources('<video src="/x.mp4"></video>', 'https://ani-stream.com/x')).toEqual([]);
        expect(pickAniStreamUrl([])).toBeNull();
    });
});

describe('HotlinkCc port', () => {
    test('anti-bot challenge derives __jhash_/__jua_ and reload sleep', () => {
        const jar = new CookieJar();
        jar.set('__js_p_', '123,opaque');
        const html = '<script>window.location.reload();</script><!-- , 1 * 2500); -->';
        expect(requiresHotlinkAntiBot(html)).toBe(true);
        expect(applyHotlinkAntiBot(html, jar, DEFAULT_USER_AGENT)).toBe(2500);
        expect(getHotlinkJHash(123)).toBe(596);
        expect(jar.get('__jhash_')).toBe('596');
        expect(jar.get('__jua_')).toBe(encodeURIComponent(DEFAULT_USER_AGENT));
    });

    test('challenge without __js_p_ cookie is unsolvable and leaves the jar untouched', () => {
        const jar = new CookieJar();
        expect(applyHotlinkAntiBot('<script>window.location.reload()</script>', jar, DEFAULT_USER_AGENT)).toBe(0);
        expect(jar.get('__jhash_')).toBeUndefined();
        expect(requiresHotlinkAntiBot('<video src="https://cdn.hotlink.cc/v.mp4"></video>')).toBe(false);
    });

    test('official download_orig response yields the direct link', () => {
        const html = '<a id="direct_link" href="/dl/abc123">Download</a>';
        expect(extractHotlinkDirectLink(html, 'https://hotlink.cc/abc123')).toBe('https://hotlink.cc/dl/abc123');
        const media = '<video><source src="https://cdn.hotlink.cc/v/clip.mp4"></video>';
        expect(extractHotlinkDirectLink(media, 'https://hotlink.cc/abc123')).toBe('https://cdn.hotlink.cc/v/clip.mp4');
    });
});

describe('LarhuCom port', () => {
    test('rewrites /play.php?id= to the /embed- page JD uses', () => {
        expect(normalizeLarhuUrl('https://larhu.website/play.php?id=abc123def456')).toBe(
            'https://larhu.website/embed-abc123def456.html',
        );
        expect(normalizeLarhuUrl('https://larhu.website/embed-abc123def456.html')).toBe(
            'https://larhu.website/embed-abc123def456.html',
        );
        expect(normalizeLarhuUrl('https://larhu.website/abc123def456')).toBe('https://larhu.website/abc123def456');
    });
});

describe('xfs_yetishare batch 2 overrides', () => {
    const samples: Record<string, { offline: string[]; online: string }> = {
        'hoster:StreamvidNet': {
            offline: ['<div class="not-found-text">File not found</div>'],
            online: '<video><source src="https://cdn.streamvid.net/720.mp4"></video>',
        },
        'hoster:StreamwishCom': {
            offline: [
                '<div>This video has been locked watch or does not exist</div>',
                '<div> Video temporarily not available</div>',
            ],
            online: '<video><source src="https://cdn.streamwish.com/720.mp4"></video>',
        },
        'hoster:SupervideoTv': {
            offline: ['<div class="fake-signup">Create a free account</div>'],
            online: '<video><source src="https://cdn.supervideo.cc/720.mp4"></video>',
        },
        'hoster:TurbovidCo': {
            offline: ['<div>Video no available at the moment </div>'],
            online: '<video><source src="https://cdn.turbovid.org/720.mp4"></video>',
        },
        'hoster:UpstreamTo': {
            offline: ['<img src="/image-404.png" alt="not found">'],
            online: '<video><source src="https://cdn.upstream.to/720.mp4"></video>',
        },
        'hoster:VidmolyTo': {
            offline: [
                '<a href="/notice.php">notice</a>',
                '<title> Video not found</title>',
                '<title> Please wait </title>',
            ],
            online: '<video><source src="https://cdn.vidmoly.me/720.mp4"></video>',
        },
        'hoster:VidnestIo': {
            offline: ['<title>Watch </title><div> Download video</div>'],
            online: '<title>Watch </title><div> Download video</div><a href="/d/abc123def456">download</a>',
        },
        'hoster:VidozaNet': {
            offline: [
                '<div>Conversion stage :</div><title>Watch </title>',
                '<a href="/embed-.html" class="x">open</a>',
                '<div>Reason for deletion: copyright</div>',
            ],
            online: '<video><source src="https://cdn.vidoza.net/720.mp4"></video>',
        },
        'hoster:VtubeTo': {
            offline: ['<h1> File Not Found</h1>', '<p>The file expired</p>', '<img src="/assets/bge2.jpg">'],
            online: '<video><source src="https://cdn.vtube.network/720.mp4"></video>',
        },
    };

    const specs = loadPluginSpecs();

    for (const [key, sample] of Object.entries(samples)) {
        test(`${key} offline markers match JD isOffline()`, () => {
            const spec = specs[key];
            expect(spec?._jd).toMatch(/^hoster\/[A-Za-z0-9]+\.java:\d+-\d+$/);
            expect(spec?.offlineRegexes?.length ?? 0).toBeGreaterThan(0);
            for (const html of sample.offline) {
                expect(matchesOfflineSpec(html, spec?.offlineRegexes)).toBe(true);
            }
            expect(matchesOfflineSpec(sample.online, spec?.offlineRegexes)).toBe(false);
        });
    }
});

describe('VeevTo port', () => {
    test('R is an identity for ASCII tokens and buildArray splits step counts', () => {
        expect(R('abc123')).toBe('abc123');
        expect(buildArray('100')).toEqual([[0]]);
        expect(buildArray('31200')).toEqual([[0, 2, 1]]);
    });

    test('a/p/T/L round-trip hex-encoded bytes', () => {
        expect(p('68747470')).toEqual([104, 116, 116, 112]);
        expect(a([104, 116, 116, 112])).toBe('http');
        expect(T('abcd')).toBe('dcba');
        expect(L('68747470', [])).toBe('68747470');
        expect(L('68747470', [0])).toBe('http');
    });

    test('decodes the player API source with the token step array', () => {
        const source = 'https://cdn.veev.to/x.mp4';
        const hex = [...new TextEncoder().encode(source)].map((b) => b.toString(16).padStart(2, '0')).join('');
        expect(decodeVeevPlayerSource('100', hex)).toBe(source);
    });

    test('extracts the obfuscated token and the file code', () => {
        expect(extractVeevToken('<script>window._vvto [ _fc ] = "100";</script>')).toBe('100');
        expect(extractVeevToken('<video src="/x.mp4"></video>')).toBeNull();
        expect(extractVeevFileCode('https://veev.to/e/Abc123')).toBe('Abc123');
        expect(extractVeevFileCode('https://veev.to/d/Abc123')).toBe('Abc123');
    });
});

describe('VinovoTo port', () => {
    test('reads the page token and CDN origin', () => {
        const html =
            '<meta name="token" content="0123456789abcdef0123456789abcdef"><div data-base="https://cdn.vinovo.to/"></div>';
        expect(extractVinovoConfig(html)).toEqual({
            token: '0123456789abcdef0123456789abcdef',
            cdn: 'https://cdn.vinovo.to/',
        });
        expect(extractVinovoConfig('<html></html>')).toEqual({ token: undefined, cdn: undefined });
    });

    test('builds the stream endpoint JD plays', () => {
        expect(buildVinovoStreamUrl('https://cdn.vinovo.to/', 'abc')).toBe('https://cdn.vinovo.to/stream/abc');
        expect(buildVinovoStreamUrl('https://cdn.vinovo.to', 'abc')).toBe('https://cdn.vinovo.to/stream/abc');
    });

    test('extracts the 12+ character fuid from /e/ and /d/ links', () => {
        expect(extractVinovoFuid('https://vinovo.to/e/abc123def456')).toBe('abc123def456');
        expect(extractVinovoFuid('https://vinovo.to/d/abcdefghijkl')).toBe('abcdefghijkl');
        expect(extractVinovoFuid('https://vinovo.to/')).toBeNull();
    });
});

describe('xfs_yetishare batch 3 overrides', () => {
    const samples: Record<string, { offline: string; online: string }> = {
        'hoster:XxembedCom': {
            offline: '<h2>Download video</h2>',
            online: '<video><source src="https://cdn.xxembed.com/720.mp4"></video>',
        },
    };

    const specs = loadPluginSpecs();

    for (const [key, sample] of Object.entries(samples)) {
        test(`${key} offline markers match JD isOffline()`, () => {
            const spec = specs[key];
            expect(spec?._jd).toMatch(/^hoster\/[A-Za-z0-9]+\.java:\d+-\d+$/);
            expect(matchesOfflineSpec(sample.offline, spec?.offlineRegexes)).toBe(true);
            expect(matchesOfflineSpec(sample.online, spec?.offlineRegexes)).toBe(false);
        });
    }
});

describe('WorldBytezCom port', () => {
    test('rewrites ?op=login&redirect= links to the official /d/<fuid> page', () => {
        expect(normalizeWorldBytezUrl('https://worldbytez.xyz/?op=login&redirect=abc123def456')).toBe(
            'https://worldbytez.xyz/d/abc123def456',
        );
        expect(normalizeWorldBytezUrl('https://worldbytez.xyz/abc123def456')).toBe(
            'https://worldbytez.xyz/abc123def456',
        );
    });
});

describe('YouWatchOrg port', () => {
    test('downgrades https links to http because JD declares no HTTPS support', () => {
        expect(normalizeYouWatchUrl('https://youwatch.org/abc123def456')).toBe('http://youwatch.org/abc123def456');
        expect(normalizeYouWatchUrl('http://youwatch.org/abc123def456')).toBe('http://youwatch.org/abc123def456');
        expect(normalizeYouWatchUrl('not a url')).toBe('not a url');
    });
});
