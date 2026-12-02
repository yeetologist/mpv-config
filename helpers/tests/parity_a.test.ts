import { describe, expect, test } from 'bun:test';
import { extractSpecJsonUrls, getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { parseAlphatvMedia } from '../plugins/hosters/AlphatvGr.ts';
import { findAnimeggEmbedUrls, parseAnimeggSources } from '../plugins/hosters/AnimeggOrg.ts';
import { parseAnimeoutContinueUrl, parseAnimeoutMediaUrl } from '../plugins/hosters/AnimeoutCom.ts';
import {
    extractAnimeUltimeFid,
    parseAnimeUltimeLinkJson,
    parseAnimeUltimePremium,
} from '../plugins/hosters/AnimeUltimeNet.ts';
import { buildCivitaiMedia, parseCivitaiEmbedded } from '../plugins/hosters/CivitaiCom.ts';
import { extractFile2btcFid, parseFile2btcBase } from '../plugins/hosters/File2btcCom.ts';
import { parseFile4GoDllink, parseFile4GoForm } from '../plugins/hosters/File4GoCom.ts';
import { buildFileskachatDllink } from '../plugins/hosters/FileskachatCom.ts';
import { extractFirestreamBlob, parseFirestreamResolve } from '../plugins/hosters/FirestreamTo.ts';
import { buildFlyfileHls, parseFlyfileAssign, parseFlyfilePublic } from '../plugins/hosters/FlyfileApp.ts';
import { buildFondsfinanzVideoUrl } from '../plugins/hosters/FondsfinanzDe.ts';
import { buildFreeDiscEmbedUrl, extractFreeDiscFid, parseFreeDiscStreamUrl } from '../plugins/hosters/FreeDiscPl.ts';
import { extractGivemegayIds, parseGivemegayDownloadUrl } from '../plugins/hosters/GivemegayCom.ts';
import { buildGxplayerHlsPath, parseGxplayerMedia } from '../plugins/hosters/GxplayerXyz.ts';
import { normalizeHeavyRUrl } from '../plugins/hosters/HeavyRCom.ts';
import { buildPeerTubeApiUrl, extractPeerTubeFid, pickPeerTubeMedia } from '../plugins/hosters/JoinPeerTubeOrg.ts';
import { extractLivestreamFid, parseLivestreamConfig, pickLivestreamEntry } from '../plugins/hosters/LiveStreamCom.ts';
import { extractMaisUolMediaId, pickMaisUolMedia } from '../plugins/hosters/MaisUolComBr.ts';
import { buildMixuploadPlayUrl, extractMixuploadTrackId } from '../plugins/hosters/MixUploadOrg.ts';
import { buildMp4playerMasterUrl, extractMp4playerHlsMaster } from '../plugins/hosters/Mp4playerSite.ts';
import {
    buildMusic163Mp3Url,
    extractMusic163Id,
    parseMusic163MvUrl,
    parseMusic163SongDfsId,
} from '../plugins/hosters/Music163Com.ts';
import { buildOtakuAttitudeDirect, extractOtakuAttitudeFid } from '../plugins/hosters/OtakuAttitudeNet.ts';
import { buildPeestreamMasterUrl, parsePeestreamPlayer } from '../plugins/hosters/PeestreamCom.ts';
import {
    extractBfiVideoId,
    extractOoyalaMobilePlayerUrl,
    extractOoyalaStreamsJson,
    parseOoyalaIpadUrl,
} from '../plugins/hosters/PlayerBfiOrgUk.ts';
import { extractPlaymateFid, parsePlaymateSx } from '../plugins/hosters/PlaymateTo.ts';
import { extractPscpFid, parsePscpReplayUrl } from '../plugins/hosters/PscpTv.ts';
import { extractPuls4MobileIdFromPage, parsePuls4Single } from '../plugins/hosters/Puls4Com.ts';
import { extractRecTubeFid, extractRecTubeFileId } from '../plugins/hosters/RecTubeCom.ts';
import { extractRonemoFid, parseRonemoLink } from '../plugins/hosters/RonemoCom.ts';
import {
    buildRufoxFilesUrl,
    buildRufoxVideoUrl,
    extractRufoxContinueUrl,
    extractRufoxVideoId,
} from '../plugins/hosters/RufoxRu.ts';
import { extractSextvxFid, extractSextvxSource, isSextvxEmbedUrl } from '../plugins/hosters/SextvxCom.ts';
import { buildSledujtetoPlayerUrl, parseSledujtetoHash, parseSledujtetoInit } from '../plugins/hosters/SledujtetoCz.ts';
import { parseBrightcovePageConfig, pickBrightcoveHttpSource } from '../plugins/hosters/SternDe.ts';
import {
    buildStreamflashStreamUrl,
    extractStreamflashFid,
    parseStreamflashVideoId,
} from '../plugins/hosters/StreamflashSx.ts';
import { extractStreamupFid, parseStreamupStreamingUrl } from '../plugins/hosters/StreamupWs.ts';
import { buildTurbostreamStreamUrl, extractTurbostreamFid } from '../plugins/hosters/TurbostreamTv.ts';
import { parseTvnowManifest, parseTvnowUrlPart } from '../plugins/hosters/TvnowDe.ts';
import { extractTweetId, parseTwitterTrack, parseTwitterVmap } from '../plugins/hosters/TwitterCom.ts';
import { extractVeohPermalink, parseVeohVideoJson } from '../plugins/hosters/VeohCom.ts';
import { extractVidaraFid, parseVidaraStream } from '../plugins/hosters/VidaraTo.ts';
import { decodeVidsonicUrl, extractVidsonicEncoded } from '../plugins/hosters/VidsonicNet.ts';
import { extractVineFid, parseVinePost } from '../plugins/hosters/VineCo.ts';
import { decodeVixeoSource, parseVixeoConfig } from '../plugins/hosters/VixeoIo.ts';
import { parseVizeyApi } from '../plugins/hosters/VizeyCo.ts';
import { isVscoMediaUrl } from '../plugins/hosters/VscoCo.ts';
import { buildWebmshareDirectUrl, extractMatureForm } from '../plugins/hosters/WebmshareCom.ts';
import { decodeXporniumDllink, extractXporniumB64 } from '../plugins/hosters/XporniumNet.ts';
import { buildYapfilesDllink, extractYapfilesLinkpart, extractYapfilesToken } from '../plugins/hosters/YapfilesRu.ts';
import { parseYounowApi } from '../plugins/hosters/YounowCom.ts';
import {
    extractYourUploadDataUrl,
    extractYourUploadFid,
    extractYourUploadNext,
} from '../plugins/hosters/YourUploadCom.ts';
import { extractYuvutuDllink, extractYuvutuId } from '../plugins/hosters/YuvutuCom.ts';

describe('parity batch A - spec overrides', () => {
    test('BoyzTubeCom free <source> regexes match both attribute orders', () => {
        const spec = getPluginSpec('hoster', 'BoyzTubeCom');
        const srcFirst = '<video><source src="https://cdn.boyztube.com/videos/clip.mp4" type="video/mp4"></video>';
        const typeFirst = '<video><source type="video/mp4" src="https://cdn.boyztube.com/videos/clip2.flv"></video>';
        const base = 'https://boyztube.com/abc/watch/clip.html';
        expect(runSpecRegexes(srcFirst, spec.regexes, base)).toContain('https://cdn.boyztube.com/videos/clip.mp4');
        expect(runSpecRegexes(typeFirst, spec.regexes, base)).toContain('https://cdn.boyztube.com/videos/clip2.flv');
    });

    test('BrighteonCom picks the HLS source regardless of key order', () => {
        const spec = getPluginSpec('hoster', 'BrighteonCom');
        // __NEXT_DATA__ is JSON, so slashes arrive escaped as \/.
        const typeFirst = '{"type":"application/x-mpegURL","src":"https:\\/\\/cdn.brighteon.com\\/hls\\/master.m3u8"}';
        const srcFirst = '{"src":"https:\\/\\/cdn.brighteon.com\\/hls2\\/master.m3u8","type":"application/x-mpegURL"}';
        const base = 'https://www.brighteon.com/abc';
        expect(runSpecRegexes(typeFirst, spec.regexes, base)).toContain('https://cdn.brighteon.com/hls/master.m3u8');
        expect(runSpecRegexes(srcFirst, spec.regexes, base)).toContain('https://cdn.brighteon.com/hls2/master.m3u8');
    });

    test('FocusDe regexes cover hdurl/sdurl, contentUrl and the videourl fallbacks', () => {
        const spec = getPluginSpec('hoster', 'FocusDe');
        const html = [
            'hdurl     = "https://cdn.focus.de/hd.mp4"',
            'sdurl = "https://cdn.focus.de/sd.mp4"',
            '"contentUrl":"https:\\/\\/cdn.focus.de\\/embedded.mp4"',
            '"videourl" : "https://cdn.focus.de/fallback.mp4"',
        ].join('\n');
        const urls = runSpecRegexes(html, spec.regexes, 'https://www.focus.de/x_id_1.html');
        expect(urls).toContain('https://cdn.focus.de/hd.mp4');
        expect(urls).toContain('https://cdn.focus.de/sd.mp4');
        expect(urls).toContain('https://cdn.focus.de/embedded.mp4');
        expect(urls).toContain('https://cdn.focus.de/fallback.mp4');
    });

    test('AnimeggOrg has no override left behind (ported instead)', () => {
        const spec = getPluginSpec('hoster', 'AnimeggOrg');
        expect(spec.jsonKeys ?? []).not.toContain('file');
    });
});

describe('parity batch A - ports', () => {
    test('AlphatvGr parses data-url and data-plugin-player JSON', () => {
        const direct = '<div id="currentvideourl" data-url="https://cdn.alphatv.gr/shows/20240101_clip.mp4"></div>';
        expect(parseAlphatvMedia(direct)).toBe('https://cdn.alphatv.gr/shows/20240101_clip.mp4');

        const asJson =
            '<div id="currentvideourl" data-plugin-kplayer="{&quot;url&quot;:&quot;https://cdn.alphatv.gr/x/y.mp4&quot;}"></div>';
        expect(parseAlphatvMedia(asJson)).toBe('https://cdn.alphatv.gr/x/y.mp4');
    });

    test('AnimeggOrg picks the highest label and follows /embed/ iframes', () => {
        const html = [
            '<iframe src="https://www.animegg.org/embed/42"></iframe>',
            '<script>videoSources = [',
            '{"label":"360p","file":"https:\\/\\/cdn.animegg.org\\/v\\/ep1-360.mp4"},',
            '{"label":"1080p","file":"https:\\/\\/cdn.animegg.org\\/v\\/ep1-1080.mp4"},',
            '{"label":"720p","file":"https:\\/\\/cdn.animegg.org\\/v\\/ep1-720.mp4"}];</script>',
        ].join('\n');
        expect(parseAnimeggSources(html)).toBe('https://cdn.animegg.org/v/ep1-1080.mp4');
        expect(findAnimeggEmbedUrls('<iframe src="/embed/7"></iframe>', 'https://www.animegg.org/x')).toEqual([
            'https://www.animegg.org/embed/7',
        ]);
        expect(parseAnimeggSources("videoSources = [{'label':'480p','file':'https://c/480.mp4'}];")).toBe(
            'https://c/480.mp4',
        );
        expect(parseAnimeggSources('<html>no player</html>')).toBeNull();
    });

    test('AnimeoutCom parses continue URL then media URL', () => {
        const series = '<a href="https://ddl.animeout.xyz/public.php?x=1">continue</a>';
        expect(parseAnimeoutContinueUrl(series)).toBe('https://ddl.animeout.xyz/public.php?x=1');

        const cont = '<script>var url = "https://cdn.animeout.xyz/clip.mp4";</script>';
        expect(parseAnimeoutMediaUrl(cont)).toBe('https://cdn.animeout.xyz/clip.mp4');
    });

    test('AnimeUltimeNet parses fid, premium link and authorized JSON link', () => {
        expect(extractAnimeUltimeFid('https://www.anime-ultime.net/info-0-1/1234/my-show')).toBe('1234');
        expect(extractAnimeUltimeFid('https://www.anime-ultime.net/ddl/5678/orig/show.mp4')).toBe('5678');
        expect(parseAnimeUltimeLinkJson('{"link":"https://cdn.anime-ultime.net/dl/1234/orig/x.mp4"}')).toBe(
            'https://cdn.anime-ultime.net/dl/1234/orig/x.mp4',
        );
        expect(parseAnimeUltimeLinkJson('{"wait":10}')).toBeNull();
        expect(parseAnimeUltimePremium('<a href="/ddl/1234/orig/MyShow.mp4">x</a>', '1234')).toBe(
            '/ddl/1234/orig/MyShow.mp4',
        );
    });

    test('CivitaiCom uses mantine original or builds the video URL from tRPC data', () => {
        const original =
            '<img class="mantine-it6rft" src="https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/abc/original=true/clip.mp4">';
        expect(buildCivitaiMedia(original)?.url).toBe(
            'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/abc/original=true/clip.mp4',
        );

        const embedded = {
            props: {
                pageProps: {
                    trpcState: {
                        json: {
                            queries: [
                                {
                                    queryKey: [['image', 'get']],
                                    state: {
                                        data: {
                                            url: 'uuid/path',
                                            type: 'video',
                                            name: 'clip.mp4',
                                            metadata: { width: 1280 },
                                        },
                                    },
                                },
                            ],
                        },
                    },
                },
            },
        };
        const page = `<script type="application/json">${JSON.stringify(embedded)}</script>`;
        expect(parseCivitaiEmbedded(page).image?.type).toBe('video');
        expect(buildCivitaiMedia(page)?.url).toBe(
            'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/uuid/path/optimized=true/clip.mp4',
        );
    });

    test('File2btcCom parses the free base URL', () => {
        const html = "<span>use <a href='https://cdn.file2btc.com/dl/token='>here</a>";
        expect(parseFile2btcBase(html)).toBe('https://cdn.file2btc.com/dl/token=');
        expect(extractFile2btcFid('https://file2btc.com/file.AbC123')).toBe('AbC123');
    });

    test('File4GoCom parses the download form and final link', () => {
        const html =
            '<form method="POST" action="/getdownload/abc"><input type="hidden" name="id" value="42"><button>CRIAR DOWNLOAD</button></form>';
        const form = parseFile4GoForm(html, 'https://file4go.net/x/abc');
        expect(form?.action).toBe('https://file4go.net/getdownload/abc');
        expect(form?.method).toBe('POST');
        expect(form?.fields.id).toBe('42');

        expect(parseFile4GoDllink('<a class="novobotao download" href="https://cdn.file4go.net/v.mp4">x</a>')).toBe(
            'https://cdn.file4go.net/v.mp4',
        );
    });

    test('FileskachatCom builds getfile link from the URL id', () => {
        expect(buildFileskachatDllink('https://fileskachat.com/file/12345_ABCDEF0123456789ABCDEF0123456789.html')).toBe(
            'http://fileskachat.com/getfile/12345_ABCDEF0123456789ABCDEF0123456789',
        );
    });

    test('FirestreamTo extracts token-blob and signedVideoUrl', () => {
        expect(extractFirestreamBlob('<script id="token-blob" type="text/plain"> abc.def </script>')).toBe('abc.def');
        expect(parseFirestreamResolve('{"signedVideoUrl":"https://cdn.firestream.to/v.mp4"}')).toBe(
            'https://cdn.firestream.to/v.mp4',
        );
        expect(parseFirestreamResolve('{"signedVideoUrl":null}')).toBeNull();
    });

    test('FlyfileApp parses API responses and builds the HLS master URL', () => {
        expect(
            parseFlyfilePublic(
                '{"token":"tok","status":"READY","name":"v.mp4","videoSettings":{"disableDownload":true}}',
            ),
        ).toEqual({ token: 'tok', status: 'READY', name: 'v.mp4', disableDownload: true });
        expect(
            parseFlyfilePublic('{"token":"tok","status":"READY","videoSettings":{"disableDownload":false}}'),
        ).toEqual({
            token: 'tok',
            status: 'READY',
            name: undefined,
            disableDownload: false,
        });
        expect(parseFlyfileAssign('{"url":"https://streaming-1.flyfile.app","token":"abc"}')).toEqual({
            url: 'https://streaming-1.flyfile.app',
            token: 'abc',
        });
        expect(buildFlyfileHls({ url: 'https://streaming-1.flyfile.app/', token: 'abc' })).toBe(
            'https://streaming-1.flyfile.app/hls/abc/master.m3u8',
        );
    });
});

describe('parity batch 1 - spec overrides', () => {
    test('FourSharedCom captures the stream URL from the legacy flv/mp4 variables', () => {
        const spec = getPluginSpec('hoster', 'FourSharedCom');
        const html = "<script>var mp4Link = 'https://dc1.4shared.com/download/abc/clip.mp4?tsid=1';</script>";
        expect(runSpecRegexes(html, spec.regexes, 'https://www.4shared.com/video/abc')).toContain(
            'https://dc1.4shared.com/download/abc/clip.mp4?tsid=1',
        );
    });

    test('GayTubeCom picks the highest configured quality', () => {
        const spec = getPluginSpec('hoster', 'GayTubeCom');
        const html = [
            'flashvars.quality_720p = "https://cdn.gaytube.com/720.mp4";',
            'flashvars.quality_360p = "https://cdn.gaytube.com/360.mp4";',
        ].join('\n');
        const urls = runSpecRegexes(html, spec.regexes, 'https://www.gaytube.com/media/1');
        expect(urls[0]).toBe('https://cdn.gaytube.com/720.mp4');
        expect(urls).toContain('https://cdn.gaytube.com/360.mp4');
    });

    test('LoadvidCom reads const newUrl from the play page', () => {
        const spec = getPluginSpec('hoster', 'LoadvidCom');
        const html = "<script>const newUrl = 'https://cdn.loadvid.com/hls/abc/master.m3u8';</script>";
        expect(runSpecRegexes(html, spec.regexes, 'https://cdn.loadvid.com/videos/play/abcdefghij123456')).toEqual([
            'https://cdn.loadvid.com/hls/abc/master.m3u8',
        ]);
    });
});

describe('parity batch 1 - ports', () => {
    test('FondsfinanzDe swaps /index.php for /video.mp4 on the amazonaws redirect', () => {
        expect(buildFondsfinanzVideoUrl('https://s3.amazonaws.com/2024-05-01/index.php')).toBe(
            'https://s3.amazonaws.com/2024-05-01/video.mp4',
        );
        expect(buildFondsfinanzVideoUrl('https://example.com/2024-05-01/index.php')).toBeNull();
    });

    test('FreeDiscPl finds the fid, embed URL and stream URL', () => {
        expect(extractFreeDiscFid('https://freedisc.pl/moj-film,f-12345,mp4')).toBe('12345');
        expect(extractFreeDiscFid('https://freedisc.pl/embed/video/987')).toBe('987');
        expect(buildFreeDiscEmbedUrl('https://freedisc.pl/embed/audio/987', '987')).toBe(
            'https://freedisc.pl/embed/audio/987',
        );
        expect(parseFreeDiscStreamUrl('<video data-video-url="https://s.freedisc.pl/video/987/x.mp4"></video>')).toBe(
            'https://s.freedisc.pl/video/987/x.mp4',
        );
        expect(parseFreeDiscStreamUrl('<script src="https://stream.freedisc.pl/video/987/abc"></script>')).toBe(
            'https://stream.freedisc.pl/video/987/abc',
        );
    });

    test('GivemegayCom parses ids and the download API JSON', () => {
        expect(extractGivemegayIds('http://www.givemegay.com/12345/my-clip.html')).toEqual({
            vid: '12345',
            filename: 'my-clip',
        });
        expect(
            parseGivemegayDownloadUrl('{"data":{"download_url":"https://cdn.givemegay.com/v.mp4","filesize":"10 MB"}}'),
        ).toBe('https://cdn.givemegay.com/v.mp4');
        expect(parseGivemegayDownloadUrl('{"data":{}}')).toBeNull();
    });

    test('GxplayerXyz builds the HLS master path from md5/uid/id', () => {
        const media = parseGxplayerMedia('{"md5":"0123456789abcdef0123456789abcdef","uid":"42","id":"7"}');
        expect(media).toEqual({ md5: '0123456789abcdef0123456789abcdef', uid: '42', id: '7' });
        if (!media) throw new Error('expected Gxplayer media metadata');
        expect(buildGxplayerHlsPath(media)).toBe(
            '/m3u8/42/0123456789abcdef0123456789abcdef/master.txt?s=1&id=7&cache=1',
        );
        expect(parseGxplayerMedia('<html>no data</html>')).toBeNull();
    });

    test('HeavyRCom appends /x/ only to slug-less video URLs', () => {
        expect(normalizeHeavyRUrl('https://www.heavy-r.com/video/12345')).toBe(
            'https://www.heavy-r.com/video/12345/x/',
        );
        expect(normalizeHeavyRUrl('https://www.heavy-r.com/video/12345/slug/')).toBe(
            'https://www.heavy-r.com/video/12345/slug/',
        );
    });

    test('JoinPeerTubeOrg prefers files, then playlist files, then HLS', () => {
        expect(extractPeerTubeFid('https://tube.example.org/w/abc-123')).toBe('abc-123');
        expect(extractPeerTubeFid('https://tube.example.org/videos/watch/xyz')).toBe('xyz');
        expect(buildPeerTubeApiUrl('https://tube.example.org/w/abc', 'abc')).toBe(
            'https://tube.example.org/api/v1/videos/abc',
        );

        const direct = 'https://tube.example.org/static/web-videos/abc-720.mp4';
        expect(pickPeerTubeMedia({ files: [{ fileDownloadUrl: direct }] })).toBe(direct);

        const stream = 'https://tube.example.org/static/streaming-playlists/hls/abc/720.mp4';
        expect(
            pickPeerTubeMedia({
                files: [],
                streamingPlaylists: [
                    {
                        playlistUrl: 'https://tube.example.org/static/streaming-playlists/hls/abc/master.m3u8',
                        files: [{ fileDownloadUrl: stream }],
                    },
                ],
            }),
        ).toBe(stream);

        expect(
            pickPeerTubeMedia({
                files: [],
                streamingPlaylists: [
                    { playlistUrl: 'https://tube.example.org/static/streaming-playlists/hls/abc/master.m3u8' },
                ],
            }),
        ).toBe('https://tube.example.org/static/streaming-playlists/hls/abc/master.m3u8');
    });

    test('LiveStreamCom selects the matching feed entry and skips unsupported.mp4', () => {
        const config = {
            event: {
                feed: {
                    data: [
                        {
                            type: 'video',
                            data: {
                                id: 111,
                                caption: 'Other',
                                secure_progressive_url: 'https://cdn.livestream.com/other.mp4',
                            },
                        },
                        {
                            type: 'video',
                            data: {
                                id: 222,
                                caption: 'Chosen',
                                secure_progressive_url: 'https://cdn.livestream.com/unsupported.mp4',
                                secure_m3u8_url: 'https://cdn.livestream.com/222.m3u8',
                            },
                        },
                    ],
                },
            },
        };
        const picked = pickLivestreamEntry(config, '222');
        expect(picked?.url).toBe('https://cdn.livestream.com/222.m3u8');
        expect(picked?.caption).toBe('Chosen');
        expect(pickLivestreamEntry(config, '999')).toBeNull();

        const html = '<script>window.config = {"event":{"feed":{"data":[]}}};</script>';
        expect(parseLivestreamConfig(html)).toBe('{"event":{"feed":{"data":[]}}}');
        expect(extractLivestreamFid('https://livestream.com/cnet/LG/videos/85498136')).toBe('85498136');
    });

    test('MaisUolComBr resolves mediaId and picks the HLS/audio URL', () => {
        expect(extractMaisUolMediaId('https://player.mais.uol.com.br/?mediaId=16970053&type=video')).toBe('16970053');
        expect(extractMaisUolMediaId('https://mais.uol.com.br/view/16970053')).toBe('16970053');
        expect(
            pickMaisUolMedia({
                item: { formats: { HLS: { url: 'https://api.mais.uol.com.br/hls/16970053/master.m3u8' } } },
            }),
        ).toBe('https://api.mais.uol.com.br/hls/16970053/master.m3u8');
        expect(pickMaisUolMedia({ item: { audioUrl: '//api.mais.uol.com.br/audio/1.mp3' } })).toBe(
            'https://api.mais.uol.com.br/audio/1.mp3',
        );
        expect(pickMaisUolMedia({ item: { formats: { HLS: {} } } })).toBeNull();
    });
});

describe('parity batch 2 - spec overrides', () => {
    test('SexyAndFunnyCom picks the video <source> URL', () => {
        const spec = getPluginSpec('hoster', 'SexyAndFunnyCom');
        const video = '<video><source src="https://cdn.sexyandfunny.com/v/clip.mp4" type="video/mp4"></video>';
        expect(runSpecRegexes(video, spec.regexes, 'https://www.sexyandfunny.com/watch_video/x_1.html')).toContain(
            'https://cdn.sexyandfunny.com/v/clip.mp4',
        );
    });
});

describe('parity batch 2 - ports', () => {
    test('MixUploadOrg extracts the track id and builds the free MP3 URL', () => {
        const html = '<a id="pl_track48271" href="#"></a><script>p.playTrackId(48271)</script>';
        expect(extractMixuploadTrackId(html)).toBe('48271');
        expect(extractMixuploadTrackId('<script>p.playTrackIdPart(99, 0)</script>')).toBe('99');
        expect(buildMixuploadPlayUrl('mixupload.org', '48271')).toBe(
            'http://mixupload.org/player/play/48271/0/track.mp3',
        );
    });

    test('Mp4playerSite reads the HLS base and loads master.txt', () => {
        const html =
            '<script>var player={"hls":"https:\\/\\/mp4player.site\\/m3u8\\/123\\/abcDEF\\/prog.m3u8"}</script>';
        expect(extractMp4playerHlsMaster(html)).toBe('https://mp4player.site/m3u8/123/abcDEF');
        expect(buildMp4playerMasterUrl('https://mp4player.site/m3u8/123/abcDEF')).toBe(
            'https://mp4player.site/m3u8/123/abcDEF/master.txt?s=1&cache=1',
        );
    });

    test('Music163Com picks the highest quality dfsId and encrypts the MP3 path', () => {
        const json = JSON.stringify({ songs: [{ hMusic: null, mMusic: { dfsId: 344580 }, lMusic: { dfsId: 1 } }] });
        expect(parseMusic163SongDfsId(json)).toBe('344580');
        expect(buildMusic163Mp3Url('344580')).toBe('http://m9.music.126.net/QLhU18M77ch7vP9FrJ74Cw==/344580.mp3');
        expect(extractMusic163Id('http://music.163.com/#/song?id=344580')).toBe('344580');
    });

    test('Music163Com reads the MV brs URL', () => {
        const json = JSON.stringify({
            data: { brs: { 720: 'http://v.music.126.net/a.mp4', 1080: 'http://v.music.126.net/hd.mp4' } },
        });
        expect(parseMusic163MvUrl(json)).toBe('http://v.music.126.net/hd.mp4');
        expect(extractMusic163Id('http://music.163.com/mv?id=55')).toBe('55');
    });

    test('OtakuAttitudeNet returns the launch URL with a referral header', () => {
        const url = 'https://otaku-attitude.net/launch-download-1-1234-ddl-99.html';
        expect(extractOtakuAttitudeFid(url)).toBe('1234_99');
        expect(buildOtakuAttitudeDirect(url)).toEqual({
            url,
            referer: 'https://otaku-attitude.net/',
            name: '1234_99.mp4',
        });
    });

    test('PeestreamCom builds the chromecast master playlist URL', () => {
        const html =
            '<script>var MSG_ID = 987654;\nvar STOK = "abc def";\nvar STRIM_BASE = "https://cdn.peeplayer.com/";</script>';
        const player = parsePeestreamPlayer(html);
        expect(player).toEqual({ msgId: '987654', token: 'abc def', streamBase: 'https://cdn.peeplayer.com/' });
        if (!player) throw new Error('expected Peestream player config');
        expect(buildPeestreamMasterUrl(player.streamBase as string, player.msgId, player.token)).toBe(
            'https://cdn.peeplayer.com/m/987654/master.m3u8?t=abc%20def',
        );
    });

    test('PlayerBfiOrgUk walks the Ooyala chain to ipad_url', () => {
        expect(extractBfiVideoId('<div data-video="AbC123"></div>')).toBe('AbC123');
        expect(extractOoyalaMobilePlayerUrl('x mobile_player_url="http://player.ooyala.com/m?embed=1&device="')).toBe(
            'http://player.ooyala.com/m?embed=1&device=',
        );
        const streams = String.raw`var streams=window.oo_testEnv?[]:eval("{\"ipad_url\":\"https:\/\/cdn.ooyala.com\/hls\/master.m3u8\"}");`;
        const raw = extractOoyalaStreamsJson(streams);
        if (!raw) throw new Error('expected Ooyala streams blob');
        expect(parseOoyalaIpadUrl(raw)).toBe('https://cdn.ooyala.com/hls/master.m3u8');
    });

    test('PlaymateTo extracts the filecode and HLS master from api/s', () => {
        expect(extractPlaymateFid('https://playmate.to/watch/AbC123')).toBe('AbC123');
        expect(parsePlaymateSx('{"success":true,"sx":"https://cdn.playmate.to/hls/master.m3u8"}')).toBe(
            'https://cdn.playmate.to/hls/master.m3u8',
        );
        expect(parsePlaymateSx('{"success":false}')).toBeNull();
    });

    test('PscpTv reads replay_url from accessVideoPublic', () => {
        expect(extractPscpFid('https://www.pscp.tv/w/1OyKADqRqLqKb')).toBe('1OyKADqRqLqKb');
        expect(
            parsePscpReplayUrl('{"broadcast":{"replay_url":"https://prod-fastly-us-west-2.video.pscp.tv/x.m3u8"}}'),
        ).toBe('https://prod-fastly-us-west-2.video.pscp.tv/x.m3u8');
        expect(parsePscpReplayUrl('{"broadcast":{}}')).toBeNull();
    });

    test('Puls4Com finds the mobile id then the highest-priority file URL', () => {
        expect(extractPuls4MobileIdFromPage('{"x":"\\/video-grid\\/1234567"}')).toBe('1234567');
        const json = JSON.stringify({
            title: 'Clip',
            files: { h2: { url: 'https://cdn.puls4.com/h2.mp4' }, h3: { url: 'https://cdn.puls4.com/h3.mp4' } },
        });
        expect(parsePuls4Single(json)).toEqual({ url: 'https://cdn.puls4.com/h3.mp4', title: 'Clip' });
    });

    test('RecTubeCom reads the file id from the embed page', () => {
        expect(extractRecTubeFid('https://rec-tube.com/watch/123456/')).toBe('123456');
        expect(extractRecTubeFileId('<script>var id = "998877";</script>')).toBe('998877');
    });

    test('RonemoCom reads the HLS master from load-video-info', () => {
        expect(extractRonemoFid('https://ronemo.com/video/AbC-123/x')).toBe('AbC-123');
        expect(parseRonemoLink('{"success":1,"link":"https://cdn.ronemo.com/hls/master.m3u8"}')).toBe(
            'https://cdn.ronemo.com/hls/master.m3u8',
        );
        expect(parseRonemoLink('{"success":0}')).toBeNull();
    });

    test('RufoxRu follows the video code page and builds the MP4 URL', () => {
        expect(buildRufoxFilesUrl('https://files.rufox.ru/?k=abc123')).toBe(
            'https://files.rufox.ru/?Act=byCategory&k=abc123',
        );
        expect(extractRufoxContinueUrl('<a href="https://videos.rufox.ru/code/xyz">go</a>')).toBe(
            'https://videos.rufox.ru/code/xyz',
        );
        expect(extractRufoxVideoId('<video id="video_AbC123"></video>')).toBe('AbC123');
        expect(buildRufoxVideoUrl('AbC123')).toBe('https://videos.rufox.ru/video/video_AbC123.mp4');
    });

    test('SextvxCom extracts the mp4 player source', () => {
        expect(extractSextvxFid('https://sextvx.com/en/video/12345/my-clip')).toBe('12345');
        expect(extractSextvxFid('https://sextvx.com/embed/6789')).toBe('6789');
        expect(isSextvxEmbedUrl('https://sextvx.com/embed/6789')).toBe(true);
        const html = '<video><source src="https://sextvx.com/flux?d=web.flv&amp;s=1" type="video/mp4"></video>';
        expect(extractSextvxSource(html)).toBe('https://sextvx.com/flux?d=web.flv&amp;s=1');
    });
});

describe('parity batch 3 - spec overrides', () => {
    test('SigmatvCom reads the <source> tag and the /media fallback', () => {
        const spec = getPluginSpec('hoster', 'SigmatvCom');
        const source = '<video><source type="video/mp4" src="http://media.sigmatv.com/media2/ep1.mp4" /></video>';
        expect(runSpecRegexes(source, spec.regexes, 'https://www.sigmatv.com/shows/x/episodes/1')).toContain(
            'http://media.sigmatv.com/media2/ep1.mp4',
        );
        const fallback = 'var playerUrl = "https://cdn.sigmatv.com/media3/ep2.flv"';
        expect(runSpecRegexes(fallback, spec.regexes, 'https://www.sigmatv.com/shows/x/episodes/2')).toContain(
            'https://cdn.sigmatv.com/media3/ep2.flv',
        );
    });

    test('SwiftloadIo flags the not_found error code as offline', () => {
        const spec = getPluginSpec('hoster', 'SwiftloadIo');
        expect(matchesOfflineSpec("<script>let error = 'not_found';</script>", spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec('<div>File Name:</div>', spec.offlineRegexes)).toBe(false);
    });

    test('ToplikPl strips ?preview=1 from the <source> URL', () => {
        const spec = getPluginSpec('hoster', 'ToplikPl');
        const preview = '<video><source src="https://cdn.toplik.pl/v/clip.mp4?preview=1" type="video/mp4"></video>';
        expect(runSpecRegexes(preview, spec.regexes, 'https://toplik.pl/abcdef12')[0]).toBe(
            'https://cdn.toplik.pl/v/clip.mp4',
        );
        const trailing = '<video><source src="https://cdn.toplik.pl/v/clip2.mp4?x=1&preview=1" type="video/mp4">';
        expect(runSpecRegexes(trailing, spec.regexes, 'https://toplik.pl/abcdef12')[0]).toBe(
            'https://cdn.toplik.pl/v/clip2.mp4?x=1',
        );
        const plain = '<video><source src="https://cdn.toplik.pl/v/clip3.mp4" type="video/mp4">';
        expect(runSpecRegexes(plain, spec.regexes, 'https://toplik.pl/abcdef12')).toContain(
            'https://cdn.toplik.pl/v/clip3.mp4',
        );
    });
});

describe('parity batch 3 - ports', () => {
    test('SledujtetoCz reads init(id, server), posts and builds the player URL', () => {
        const init = parseSledujtetoInit("<script>var player = init( 12345 , 'https://s1.sledujteto.cz');</script>");
        expect(init).toEqual({ id: '12345', server: 'https://s1.sledujteto.cz' });
        expect(parseSledujtetoInit('<html>no player</html>')).toBeNull();
        expect(parseSledujtetoHash('{"hash":"a1b2c3d4"}')).toBe('a1b2c3d4');
        expect(parseSledujtetoHash('{"error":"x"}')).toBeNull();
        expect(buildSledujtetoPlayerUrl('https://s1.sledujteto.cz', 'a1b2c3d4')).toBe(
            'https://s1.sledujteto.cz/player/index/sledujteto/a1b2c3d4',
        );
    });

    test('SternDe finds the Brightcove config and prefers the best MP4 source', () => {
        const html = [
            '<video-js data-account="1234567890" data-video-id="987654321"',
            ' data-policy-key="BCpkADawqM123_abc-def"></video-js>',
        ].join('');
        expect(parseBrightcovePageConfig(html)).toEqual({
            accountId: '1234567890',
            videoId: '987654321',
            policyKey: 'BCpkADawqM123_abc-def',
        });
        expect(parseBrightcovePageConfig('<html>no video</html>')).toBeNull();

        const playback = JSON.stringify({
            sources: [
                {
                    src: 'https://edge.brightcove.com/hls/master.m3u8',
                    container: 'M2TS',
                    type: 'application/x-mpegURL',
                },
                { src: 'https://edge.brightcove.com/low.mp4', container: 'MP4', avg_bitrate: 500000 },
                { src: 'https://edge.brightcove.com/high.mp4', container: 'MP4', avg_bitrate: 2500000 },
            ],
        });
        expect(pickBrightcoveHttpSource(playback)).toBe('https://edge.brightcove.com/high.mp4');
        expect(pickBrightcoveHttpSource('{"sources":[{"src":"https://x/y.m3u8"}]}')).toBeNull();
        expect(pickBrightcoveHttpSource('not json')).toBeNull();
    });

    test('StreamflashSx maps watch/download URLs to /stream.php', () => {
        expect(extractStreamflashFid('https://streamflash.sx/watch.php?id=AbC123')).toBe('AbC123');
        expect(extractStreamflashFid('https://turbostream.tv/download_page.php?video_id=Zz9')).toBe('Zz9');
        const html = '<script>const videoId = 98765; const viewToken = "x";</script>';
        expect(parseStreamflashVideoId(html)).toBe('98765');
        expect(parseStreamflashVideoId('<html>no id</html>')).toBeNull();
        expect(buildStreamflashStreamUrl('https://streamflash.sx', '98765')).toBe(
            'https://streamflash.sx/stream.php?id=98765&type=video',
        );
    });

    test('TurbostreamTv builds the stream URL from the watch id', () => {
        expect(extractTurbostreamFid('https://turbostream.tv/watch.php?id=4242')).toBe('4242');
        expect(extractTurbostreamFid('https://turbostream.tv/watch.php?v=4242')).toBeNull();
        expect(buildTurbostreamStreamUrl('https://turbostream.tv', '4242')).toBe(
            'https://turbostream.tv/stream.php?id=4242&type=video',
        );
    });

    test('StreamupWs reads streaming_url inline or from the ajax/stream JSON', () => {
        expect(extractStreamupFid('https://streamup.ws/v/AbC123dEf4567')).toBe('AbC123dEf4567');
        expect(parseStreamupStreamingUrl('streaming_url: "https://cdn.streamup.ws/hls/master.m3u8",')).toBe(
            'https://cdn.streamup.ws/hls/master.m3u8',
        );
        expect(parseStreamupStreamingUrl('{"streaming_url":"https://cdn.streamup.ws/a/master.m3u8"}')).toBe(
            'https://cdn.streamup.ws/a/master.m3u8',
        );
        expect(parseStreamupStreamingUrl('{"streaming_url":null}')).toBeNull();
    });

    test('TvnowDe derives the API path and picks the cleartext HLS manifest', () => {
        expect(parseTvnowUrlPart('https://www.tvnow.de/serien/test-show-1234/episode-7-clip-5678')).toBe(
            'test-show/clip',
        );
        expect(parseTvnowUrlPart('https://www.tvnow.de/filme/der-film-1234')).toBeNull();

        expect(
            parseTvnowManifest(
                JSON.stringify({
                    manifest: { hds: 'https://cdn/x.f4m', hlsfairplay: 'https://cdn/x.m3u8' },
                }),
            ),
        ).toBe('https://cdn/x.m3u8');
        expect(
            parseTvnowManifest(
                JSON.stringify({ manifest: { hlsfairplay: 'x-invalid', hlsclear: 'https://cdn/c.m3u8' } }),
            ),
        ).toBe('https://cdn/c.m3u8');
        expect(parseTvnowManifest(JSON.stringify({ manifest: {} }))).toBeNull();
    });

    test('TwitterCom extracts tweet ids, track URLs and the vmap MediaFile', () => {
        expect(extractTweetId('https://x.com/user/status/1234567890')).toBe('1234567890');
        expect(extractTweetId('https://x.com/user/status/1234567890/video/77')).toBe('1234567890');
        expect(extractTweetId('https://x.com/i/videos/tweet/555')).toBe('555');
        expect(extractTweetId('https://video.twimg.com/amplify_video/vmap/1.vmap')).toBeNull();

        const track = parseTwitterTrack(
            JSON.stringify({
                track: { playbackUrl: 'https://video.twimg.com/ext/1.mp4', vmapUrl: 'https://video.twimg.com/1.vmap' },
            }),
        );
        expect(track?.playbackUrl).toBe('https://video.twimg.com/ext/1.mp4');
        expect(track?.vmapUrl).toBe('https://video.twimg.com/1.vmap');
        expect(parseTwitterTrack('{"track":{}}')?.playbackUrl).toBeNull();

        const vmap = [
            '<MediaFile type="application/x-mpegURL"><![CDATA[https://video.twimg.com/hls/master.m3u8]]></MediaFile>',
            '<MediaFile><![CDATA[https://video.twimg.com/720.mp4]]></MediaFile>',
        ].join('\n');
        expect(parseTwitterVmap(vmap)).toBe('https://video.twimg.com/720.mp4');
        expect(
            parseTwitterVmap(
                '<MediaFile type="application/x-mpegURL"><![CDATA[https://video.twimg.com/m.m3u8]]></MediaFile>',
            ),
        ).toBe('https://video.twimg.com/m.m3u8');
    });

    test('VeohCom reads the permalink and prefers HQ over Regular', () => {
        expect(extractVeohPermalink('https://www.veoh.com/watch/v1234AbCd')).toBe('v1234AbCd');
        const json = JSON.stringify({
            HQ: 'https://content.veoh.com/hq.mp4',
            Regular: 'https://content.veoh.com/reg.flv',
            title: 'Clip',
        });
        expect(parseVeohVideoJson(json)).toEqual({
            url: 'https://content.veoh.com/hq.mp4',
            title: 'Clip',
            offline: false,
        });
        expect(parseVeohVideoJson('{"Regular":"https://c/r.mp4"}')?.url).toBe('https://c/r.mp4');
        expect(parseVeohVideoJson('{"error":"404-error"}')?.offline).toBe(true);
    });

    test('VidaraTo reads streaming_url from the api/stream response', () => {
        expect(extractVidaraFid('https://vidara.to/e/AbCdEf123456')).toBe('AbCdEf123456');
        expect(extractVidaraFid('https://vidara.so/e/short')).toBeNull();
        expect(parseVidaraStream('{"title":"x","streaming_url":"https://cdn.vidara.to/hls/master.m3u8"}')).toBe(
            'https://cdn.vidara.to/hls/master.m3u8',
        );
        expect(parseVidaraStream('{"error":"Video not found"}')).toBeNull();
    });
});

/** Inverse of the JD hex/reverse obfuscation used by VidsonicNet and VixeoIo. */
function encodeReversedHex(text: string): string {
    return Array.from(text)
        .reverse()
        .map((c) => c.charCodeAt(0).toString(16).padStart(2, '0'))
        .join('|');
}

describe('parity batch A - batch 4 spec overrides', () => {
    test('VideoWoodTv matches the "file:" URL as capture group 1', () => {
        const spec = getPluginSpec('hoster', 'VideoWoodTv');
        const html = 'var player = {file: "https://cdn.videowood.tv/v/abc123.mp4", image: "https://x/y.jpg"};';
        expect(runSpecRegexes(html, spec.regexes, 'https://videowood.tv/embed/abc123')).toContain(
            'https://cdn.videowood.tv/v/abc123.mp4',
        );
    });

    test('VidsSt reads videoUrl from playerConfig and the official download button', () => {
        const spec = getPluginSpec('hoster', 'VidsSt');
        const base = 'https://vids.st/v/42';
        const html = [
            '<script>const playerConfig = {"videoName":"Clip","videoUrl":"https://cdn.vids.st/hls/master.m3u8"}</script>',
            '<a class="btn download-video-btn" href="/download/42.mp4">Download</a>',
        ].join('\n');
        expect(extractSpecJsonUrls(html, spec.jsonKeys, base)).toContain('https://cdn.vids.st/hls/master.m3u8');
        expect(runSpecRegexes(html, spec.regexes, base)).toContain('https://vids.st/download/42.mp4');
    });

    test('VitaminoGretmenCom covers /_docs/video and player file: URLs plus error-content', () => {
        const spec = getPluginSpec('hoster', 'VitaminoGretmenCom');
        expect(matchesOfflineSpec('<div class="error-content">yok</div>', spec.offlineRegexes)).toBe(true);
        const html = [
            '<script>player.setup({file: "https://cdn.vitaminogretmen.com/video/1.mp4"});</script>',
            '<video src="/_docs/video/abc.mp4"></video>',
        ].join('\n');
        const urls = runSpecRegexes(html, spec.regexes, 'https://vitaminogretmen.com/video/7');
        expect(urls).toContain('https://cdn.vitaminogretmen.com/video/1.mp4');
        expect(urls).toContain('https://vitaminogretmen.com/_docs/video/abc.mp4');
    });

    test('WebDe only accepts an mp4 contentUrl', () => {
        const spec = getPluginSpec('hoster', 'WebDe');
        const base = 'https://web.de/magazine/x';
        const html = '{"contentUrl":"https:\\/\\/cdn.web.de\\/video\\/clip.mp4","image":"x.jpg"}';
        expect(runSpecRegexes(html, spec.regexes, base)).toContain('https://cdn.web.de/video/clip.mp4');
        expect(runSpecRegexes('{"contentUrl":"https://web.de/magazine/page.html"}', spec.regexes, base)).toEqual([]);
    });
});

describe('parity batch A - batch 4 ports', () => {
    test('VidsonicNet decodes the reversed hex _0x1 payload', () => {
        const encoded = encodeReversedHex('https://cdn.vidsonic.net/hls/master.m3u8');
        const html = `<script>const _0x1 = '${encoded}';</script>`;
        const raw = extractVidsonicEncoded(html);
        expect(raw).toBe(encoded);
        expect(decodeVidsonicUrl(raw ?? '')).toBe('https://cdn.vidsonic.net/hls/master.m3u8');
        expect(decodeVidsonicUrl('zz')).toBeNull();
    });

    test('VixeoIo decodes the base64 data-config and reversed hex source', () => {
        const source = encodeReversedHex('https://cdn.vixeo.io/hls/master.m3u8');
        const config = Buffer.from(JSON.stringify({ title: 'Clip', source, isMp4: false })).toString('base64');
        const html = `<div id="streamsonic-player-root" data-config="${config}"></div>`;
        const parsed = parseVixeoConfig(html);
        expect(parsed?.title).toBe('Clip');
        expect(decodeVixeoSource(parsed?.source ?? '')).toBe('https://cdn.vixeo.io/hls/master.m3u8');
        expect(parseVixeoConfig('<html>no player</html>')).toBeNull();
    });

    test('VizeyCo reads video.url from the public API JSON', () => {
        const ok = parseVizeyApi(
            JSON.stringify({
                success: true,
                video: { filename: 'clip.mp4', size: 10, url: 'https://cdn.vizey.co/v/clip.mp4' },
            }),
        );
        expect(ok).toEqual({ success: true, url: 'https://cdn.vizey.co/v/clip.mp4', name: 'clip.mp4' });
        expect(parseVizeyApi('{"success":false,"error":"Video not found"}').success).toBe(false);
    });

    test('VineCo reads videoUrl and description from the archive post JSON', () => {
        expect(extractVineFid('https://vine.co/v/AbC123')).toBe('AbC123');
        const post = parseVinePost(
            '{"description":"Hello &amp; bye","videoUrl":"https:\\/\\/cdn.vine.co\\/v\\/abc.mp4"}',
        );
        expect(post).toEqual({ url: 'https://cdn.vine.co/v/abc.mp4', description: 'Hello & bye' });
        expect(parseVinePost('{"error":"404"}')).toBeNull();
    });

    test('VscoCo only accepts direct media URLs', () => {
        expect(isVscoMediaUrl('https://cdn.vsco.co/grid/1/abc.mp4')).toBe(true);
        expect(isVscoMediaUrl('https://cdn.vsco.co/1/master.m3u8?token=1')).toBe(true);
        expect(isVscoMediaUrl('https://vsco.co/user/grid/1')).toBe(false);
    });

    test('WebmshareCom submits the is_adult form and builds /download-webm/<id>', () => {
        const form = extractMatureForm(
            '<form id="is_adult" action="/confirm" method="post"><input type="hidden" name="adult" value="1"></form>',
        );
        expect(form).toEqual({ action: '/confirm', fields: { adult: '1' } });
        expect(extractMatureForm('<html></html>')).toBeNull();
        expect(buildWebmshareDirectUrl('https://webmshare.com/AbC123', 'AbC123')).toBe(
            'https://webmshare.com/download-webm/AbC123',
        );
    });

    test('XporniumNet base64-decodes the XPSYS payload', () => {
        const b64 = Buffer.from('https://cdn.xpornium.net/v/clip.mp4').toString('base64');
        expect(extractXporniumB64(`<script>XPSYS('${b64}')</script>`)).toBe(b64);
        expect(decodeXporniumDllink(b64)).toBe('https://cdn.xpornium.net/v/clip.mp4');
        expect(decodeXporniumDllink(Buffer.from('nope').toString('base64'))).toBeNull();
    });

    test('YapfilesRu builds the /files URL with the page token', () => {
        const linkpart = extractYapfilesLinkpart(
            'https://www.yapfiles.ru/show/123/0123456789abcdef0123456789abcdef.mp4.html',
        );
        expect(linkpart).toBe('/123/0123456789abcdef0123456789abcdef.mp4');
        const token = extractYapfilesToken('<script>var p = "?hq=1&token=AbC123&x=1";</script>');
        expect(token).toBe('AbC123');
        expect(buildYapfilesDllink(linkpart ?? '', token)).toBe(
            '/files/123/0123456789abcdef0123456789abcdef.mp4?hq=1&token=AbC123',
        );
        expect(buildYapfilesDllink(linkpart ?? '', null)).toBe('/files/123/0123456789abcdef0123456789abcdef.mp4?hq=1');
    });

    test('YounowCom reads hls and reports private broadcasts', () => {
        const ok = parseYounowApi(
            '{"errorCode":0,"videoAvailable":true,"hls":"https://cdn2.younow.com/hls/master.m3u8",' +
                '"profileUrlString":"user_1","broadcastTitle":"Live"}',
            '42',
        );
        expect(ok.url).toBe('https://cdn2.younow.com/hls/master.m3u8');
        expect(ok.name).toBe('user_1_42 - Live.mp4');
        expect(parseYounowApi('{"errorCode":247,"errorMsg":"Broadcast is private"}')).toEqual({
            url: null,
            privateContent: true,
        });
        expect(parseYounowApi('{"errorCode":263,"errorMsg":"Replay no longer exists"}').url).toBeNull();
    });

    test('YourUploadCom follows /download?file= and reads data-url', () => {
        expect(extractYourUploadFid('https://www.yourupload.com/watch/AbC123')).toBe('AbC123');
        expect(extractYourUploadFid('https://www.yourupload.com/download?file=999')).toBe('999');
        expect(extractYourUploadNext('<a href="/download?file=999">Download</a>')).toBe('/download?file=999');
        expect(extractYourUploadDataUrl('<a data-url="/download?file=999&amp;token=abc">x</a>')).toBe(
            '/download?file=999&token=abc',
        );
        expect(extractYourUploadDataUrl('<html></html>')).toBeNull();
    });

    test('YuvutuCom reads the id and the player file URL', () => {
        expect(extractYuvutuId('http://www.yuvutu.com/video/12345/some-title')).toBe('12345');
        expect(extractYuvutuId('http://www.yuvutu.com/modules.php?name=Video&op=view&video_id=777')).toBe('777');
        expect(extractYuvutuDllink('flashvars = {file: "https://cdn.yuvutu.com/v/1.mp4", image: "x.jpg"};')).toBe(
            'https://cdn.yuvutu.com/v/1.mp4',
        );
        expect(extractYuvutuDllink('<html>no player</html>')).toBeNull();
    });
});
