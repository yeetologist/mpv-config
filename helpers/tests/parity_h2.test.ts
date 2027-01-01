import { describe, expect, test } from 'bun:test';
import { createCipheriv, createHash } from 'node:crypto';
import { extractVideoFromSpecHtml } from '../engines/jd_video_spec.ts';
import { CookieJar } from '../lib/http.ts';
import { required } from '../lib/required.ts';
import * as schema from '../lib/schema.ts';
import { getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import {
    adultempireVerifyBody,
    extractAdultempireItemId,
    extractJsonString,
    parseAdultempireVerify,
} from '../plugins/decrypters/AdultempireComCrawler.ts';
import {
    aventertainmentsTitle,
    extractAventertainmentsSamples,
    extractAventertainmentsStream,
} from '../plugins/decrypters/AventertainmentsComCrawler.ts';
import { extractBangbrosTrailerMedia, isBangbrosTrailerUrl } from '../plugins/decrypters/BangbrosComCrawler.ts';
import {
    parseBangComFiles,
    parseBangComVideoObject,
    parseBangComZip,
    pickBestBangComFile,
} from '../plugins/decrypters/BangComCrawler.ts';
import {
    base58Decode,
    base58Encode,
    decodeHighpornPlayUrl,
    extractHighpornFileUrl,
    extractHighpornIds,
    extractJavhubButtons,
} from '../plugins/decrypters/HighpornNetCrawler.ts';
import { extractPorn3dxEmbeds } from '../plugins/decrypters/Porn3dxComCrawler.ts';
import {
    porntrexAlbumUrls,
    porntrexHasNextPage,
    porntrexPlaylistPageUrl,
    porntrexPlaylistUrls,
} from '../plugins/decrypters/PorntrexComCrawler.ts';
import { extractSxyprnListing, isSxyprnPostUrl } from '../plugins/decrypters/SxyprnComCrawler.ts';
import { xchinaHlsUrl, xchinaPhotoUrls } from '../plugins/decrypters/XChinaCoCrawler.ts';
import { xiaoshenkeRedirect } from '../plugins/decrypters/XiaoshenkeNetCrawler.ts';
import { parseHlsMaster, pickBestHlsVariant } from '../plugins/hls_master.ts';
import {
    akiHMasterUrl,
    extractAkiHPlaybackUrl,
    extractAkiHSignedVUrl,
    extractAkiHVideoId,
} from '../plugins/hosters/AkiHCom.ts';
import { extractAncensoredSrc, parseAncensoredPage } from '../plugins/hosters/AncensoredCom.ts';
import { anyhentaiResult } from '../plugins/hosters/AnyhentaiCom.ts';
import { aporntvVideoPageUrl } from '../plugins/hosters/AporntvCom.ts';
import { archivebateIds } from '../plugins/hosters/ArchivebateCom.ts';
import { extractAvThXyzSource } from '../plugins/hosters/AvThXyz.ts';
import { extractBadJoJoMediaUrl } from '../plugins/hosters/BadJoJoCom.ts';
import { extractBadoinkDirectMp4, extractBadoinkTrailerUrl, parseBadoinkIds } from '../plugins/hosters/BadoinkvrCom.ts';
import { bdsmstreakVideoUrl } from '../plugins/hosters/BdsmstreakCom.ts';
import { setBiguzAntiBotCookies } from '../plugins/hosters/BiguzNet.ts';
import {
    bitpornoFormRequest,
    pickBitpornoSourcesJson,
    pickBitpornoSourceTags,
} from '../plugins/hosters/BitpornoCom.ts';
import { findBoysfoodVideoUrl } from '../plugins/hosters/BoysfoodCom.ts';
import { findBurningCamelDirectUrl } from '../plugins/hosters/BurningCamelCom.ts';
import { findCloudbateSource } from '../plugins/hosters/CloudbateCom.ts';
import { findCumcamsHls } from '../plugins/hosters/CumcamsCc.ts';
import { findDefineBabeQualityPath, getDefineBabeVideoId } from '../plugins/hosters/DefineBabeCom.ts';
import { decryptDesihoesSrc, findDesihoesEncryptedUrl } from '../plugins/hosters/DesihoesCom.ts';
import { findEvilangelTrailerPath, parseEvilangelPlayerOptions } from '../plugins/hosters/EvilAngelCom.ts';
import { findFreeViewMediaUrl, findFreeViewVideoLink } from '../plugins/hosters/FreeViewMoviesCom.ts';
import { findFypttEmbedUrl, findFypttMediaUrl } from '../plugins/hosters/FypttTo.ts';
import { findGirlfriendvideosUrl } from '../plugins/hosters/GirlfriendvideosCom.ts';
import { findGotpornMp4, gotpornCanonicalUrl } from '../plugins/hosters/GotpornCom.ts';
import { extractHentaiDudeNonce, pickHentaiDudeCdnUrl } from '../plugins/hosters/HentaiDudeCom.ts';
import { pickHogTvStaticUrl } from '../plugins/hosters/HogTv.ts';
import { extractHoodConfigFile } from '../plugins/hosters/HoodAmateursCom.ts';
import { pickHqwoSource } from '../plugins/hosters/HqwoCc.ts';
import { pickHypnotubeSource } from '../plugins/hosters/HypnotubeCom.ts';
import { pickJavhdSource } from '../plugins/hosters/JavhdCom.ts';
import { pickJizzbunkerSource } from '../plugins/hosters/JizzbunkerCom.ts';
import { julesTrialUrl, pickJulesTrailer } from '../plugins/hosters/JulesjordanCom.ts';
import { pickKinkTrailer } from '../plugins/hosters/KinkCom.ts';
import { pickMilfzrSource } from '../plugins/hosters/MilfzrCom.ts';
import { oncamFileUrl } from '../plugins/hosters/OncamMe.ts';
import { pervcityTrailerUrl } from '../plugins/hosters/PervcityCom.ts';
import { aesCtr, pickPlayhydraxSource, playhydraxChunkUrl } from '../plugins/hosters/PlayhydraxCom.ts';
import { porncideStreamUrl } from '../plugins/hosters/PorncideOnline.ts';
import { pickOfficialDownload, pickSourcesJson } from '../plugins/hosters/PorndigCom.ts';
import { pickPorndoeMp4 } from '../plugins/hosters/PorndoeCom.ts';
import { pickPornezHls } from '../plugins/hosters/PornezNet.ts';
import { pickPornhexSource } from '../plugins/hosters/PornhexCom.ts';
import { pickPornlibFile } from '../plugins/hosters/PornlibCom.ts';
import { pornsocketVideoPage } from '../plugins/hosters/PornsocketCom.ts';
import { pickPornxpSource, pornxpTitle } from '../plugins/hosters/PornxpNet.ts';
import {
    recurbateDownloadPath,
    recurbateStreamUrl,
    recurbateToken,
    recurbateVideoId,
} from '../plugins/hosters/RecurbateCom.ts';
import { sexbotVideoPath } from '../plugins/hosters/SexbotCom.ts';
import { sextubeBestHls } from '../plugins/hosters/Sextube6Com.ts';
import { sexuDirectUrl } from '../plugins/hosters/SexuCom.ts';
import { stileKvsUrl, stileLegacyUrl, stileTitle } from '../plugins/hosters/StileProjectCom.ts';
import { streamclSlug } from '../plugins/hosters/StreamclClick.ts';
import { sxyprnCounter, sxyprnDigitSum, sxyprnPath, sxyprnTitle, sxyprnToken } from '../plugins/hosters/SxyprnCom.ts';
import { teenpornocityFid, teenpornocityStreamUrl } from '../plugins/hosters/TeenpornocityCom.ts';
import { thisavBaseUrlFile } from '../plugins/hosters/ThisAVCom.ts';
import { pickTrendypornSource } from '../plugins/hosters/TrendypornCom.ts';
import { pickTube8Quality, tube8MediaDefinition } from '../plugins/hosters/Tube8Com.ts';
import { uflashApiSource, uflashBase64Source } from '../plugins/hosters/UflashTv.ts';
import { usPs4FlvMask, usPs4PlayerConfigUrl, usPs4SourceUrl } from '../plugins/hosters/UnknownPornScript4.ts';
import { pickJwPlayerSource, pickUnknownPornScript5Sources } from '../plugins/hosters/UnknownPornScript5.ts';
import { pickUpskirtSource } from '../plugins/hosters/UpskirtTv.ts';
import { extractVPornoTvUrl, vpornoTvOffline } from '../plugins/hosters/VPornoTv.ts';
import { xiaoshenkeVideoUrl } from '../plugins/hosters/XiaoshenkeNet.ts';
import { pickXtremestreamVariant, xtremestreamPlayerToken } from '../plugins/hosters/XtremestreamCo.ts';
import { extractXxxAPornEmbedSrc } from '../plugins/hosters/XXXAPornCom.ts';
import { xxxBunkerCanonicalUrl, xxxBunkerInternalId, xxxBunkerPlayerSource } from '../plugins/hosters/XxxBunkerCom.ts';
import { xyouPublicUrl } from '../plugins/hosters/XyouCom.ts';
import { youramateurpornDummyUrl } from '../plugins/hosters/YouramateurpornCom.ts';
import { yourporntubeDirectUrl, yourporntubeOriginalPath } from '../plugins/hosters/YourporntubeCom.ts';
import { jsonSourceEntries, jsSourceEntries, pickBestJdSource } from '../plugins/jd_sources.ts';

const HLS_MASTER = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
    'low/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720',
    'hd/index.m3u8',
].join('\n');

describe('parity_h2: spec overrides', () => {
    test('Al4aCom: fluidplayer file key wins, then <source> tag, then og:video', () => {
        const spec = getPluginSpec('hoster', 'Al4aCom');
        expect(spec._jd).toBe('hoster/Al4aCom.java:127-138');
        const page = 'https://www.al4a.com/video/clip-title-123.html';
        const fluid =
            '<script>var p = {\'file\': \'https://cdn.al4a.test/fluid.mp4\'};</script><meta property="og:video" content="https://cdn.al4a.test/og.mp4">';
        expect(extractVideoFromSpecHtml(fluid, page, spec)?.url).toBe('https://cdn.al4a.test/fluid.mp4');
        const source = '<video><source src="https://cdn.al4a.test/src.mp4" type="video/mp4"></video>';
        expect(extractVideoFromSpecHtml(source, page, spec)?.url).toBe('https://cdn.al4a.test/src.mp4');
        const og = '<meta property="og:video" content="https://cdn.al4a.test/og.mp4">';
        expect(extractVideoFromSpecHtml(og, page, spec)?.url).toBe('https://cdn.al4a.test/og.mp4');
    });

    test('BangbrosCom: anonymous trailer videoLink and protocol-relative trailerx source', () => {
        const spec = getPluginSpec('hoster', 'BangbrosCom');
        expect(spec.cookieLoginOnly).toBe(false);
        const page = 'https://www.bangbros.com/video123/some-title';
        expect(runSpecRegexes("var videoLink = 'https://cdn.bb.test/t.mp4';", spec.regexes, page)).toEqual([
            'https://cdn.bb.test/t.mp4',
        ]);
        const src = '<source src="//cdn.bb.test/trailerx/t.mp4" type=\'video/mp4\' />';
        expect(runSpecRegexes(src, spec.regexes, page)).toEqual(['https://cdn.bb.test/trailerx/t.mp4']);
    });
});

describe('parity_h2: HLS helpers', () => {
    test('parseHlsMaster resolves variants and pickBestHlsVariant takes highest bandwidth', () => {
        const variants = parseHlsMaster(HLS_MASTER, 'https://cdn.test/master/index.m3u8');
        expect(variants.map((v) => v.url)).toEqual([
            'https://cdn.test/master/low/index.m3u8',
            'https://cdn.test/master/hd/index.m3u8',
        ]);
        expect(pickBestHlsVariant(variants)?.height).toBe(720);
    });
});

describe('parity_h2: hoster ports', () => {
    test('AkiHCom: id, playback and signed-v extraction and /v/ -> /file/ master rewrite', () => {
        expect(extractAkiHVideoId('<a onclick="displayvideo(111, 222)">')).toBe('222');
        expect(extractAkiHPlaybackUrl('x "https://v.aki-h.com/playback/v/abc123/" y')).toBe(
            'https://v.aki-h.com/playback/v/abc123/',
        );
        expect(extractAkiHSignedVUrl('"https://edge.aki-h.com/v/xyz789"')).toBe('https://edge.aki-h.com/v/xyz789');
        expect(akiHMasterUrl('https://v.aki-h.com/v/xyz789')).toBe('https://file.aki-h.com/v/xyz789/');
    });

    test('AncensoredCom: player.php link, hash and get-link JSON src', () => {
        const parsed = parseAncensoredPage(
            '<a href="x">"player.php?file=/media/1.mp4"</a><script>data: {hash: \'ab12cd\'}</script>',
        );
        expect(parsed).toEqual({ dllink: 'player.php?file=/media/1.mp4', hash: 'ab12cd' });
        const sourceOnly = parseAncensoredPage('<source type="video/mp4" src="https://cdn.test/s.mp4">');
        expect(sourceOnly.dllink).toBe('https://cdn.test/s.mp4');
        expect(extractAncensoredSrc('{"success":true,"src":"https:\\/\\/cdn.test\\/v.mp4"}')).toBe(
            'https://cdn.test/v.mp4',
        );
    });

    test('AnyhentaiCom: direct CDN link keeps javhub Referer', () => {
        expect(anyhentaiResult('https://x.anyhentai.com/clip.mp4')).toEqual({
            success: true,
            url: 'https://x.anyhentai.com/clip.mp4',
            referer: 'https://javhub.net',
            headers: { Referer: 'https://javhub.net' },
        });
    });

    test('AporntvCom: embed URL is rebuilt to the /video/-<id>.html page', () => {
        expect(aporntvVideoPageUrl('https://www.aporntv.com/embed/12345')).toBe(
            'https://www.aporntv.com/video/-12345.html',
        );
        expect(aporntvVideoPageUrl('https://www.aporntv.com/video/a-b-9.html')).toBe(
            'https://www.aporntv.com/video/a-b-9.html',
        );
    });

    test('ArchivebateCom: watch and embed URLs share the numeric id', () => {
        expect(archivebateIds('https://archivebate.com/watch/555')).toEqual({
            origin: 'https://archivebate.com',
            fid: '555',
        });
        expect(archivebateIds('https://archivebate.com/embed/555')?.fid).toBe('555');
    });

    test('AvThXyz: videoSource from the player JSON and best HLS variant', () => {
        const json = '{"videoSource":"https://cdn.test/m/master.m3u8","downloadLinks":[]}';
        expect(extractAvThXyzSource(json)).toBe('https://cdn.test/m/master.m3u8');
        expect(extractAvThXyzSource('{"videoSource":""}')).toBeUndefined();
        const best = pickBestHlsVariant(parseHlsMaster(HLS_MASTER, 'https://cdn.test/m/master.m3u8'));
        expect(best?.url).toBe('https://cdn.test/m/hd/index.m3u8');
    });

    test('BadJoJoCom: relative content_video path is prefixed with media.badjojo.com', () => {
        const html = 'addVariable("content_video", "files/videos/videos123/clip.flv")';
        expect(extractBadJoJoMediaUrl(html)).toBe('http://media.badjojo.com/files/videos/videos123/clip.flv');
        const fallback = '<a href="x">"files/videos/videosAB12/abc.flv"</a>';
        expect(extractBadJoJoMediaUrl(fallback)).toBe('http://media.badjojo.com/files/videos/videosAB12/abc.flv');
    });

    test('BadoinkvrCom: slug/id parsing, last trailer source, first direct .mp4', () => {
        expect(parseBadoinkIds('https://badoinkvr.com/video/some_title-12345/')).toEqual({
            slug: 'some_title',
            videoId: '12345',
        });
        const trailer =
            '<source src="https://cdn.test/t/low.mp4" type="video/mp4"><source src="https://cdn.test/t/high.mp4" type="video/mp4">';
        expect(extractBadoinkTrailerUrl(trailer)).toBe('https://cdn.test/t/high.mp4');
        expect(extractBadoinkDirectMp4('<script>var u = "https:\\/\\/cdn.test\\/full.mp4";</script>')).toBe(
            'https://cdn.test/full.mp4',
        );
    });

    test('BdsmstreakCom: embed URL is rebuilt to /video/<id>', () => {
        expect(bdsmstreakVideoUrl('https://www.bdsmstreak.com/embed/777')).toBe('https://www.bdsmstreak.com/video/777');
    });
});

describe('parity_h2: decrypter ports', () => {
    test('AdultempireComCrawler: item id, verify body, verify JSON and contentUrl', () => {
        expect(extractAdultempireItemId('https://player.example/gw/player/?type=trailer&item_id=555')).toBe('555');
        expect(extractAdultempireItemId('https://www.adultempire.com/1/x.html', "<script>item: '777'</script>")).toBe(
            '777',
        );
        expect(adultempireVerifyBody('42')).toContain('"item_id":42');
        expect(adultempireVerifyBody('42')).toContain('"stream_type":"trailer"');
        expect(
            parseAdultempireVerify('{"item_detail":{"title":"Foo"},"playlist_url":"https://cdn.test/p.m3u8"}'),
        ).toEqual({ title: 'Foo', playlistUrl: 'https://cdn.test/p.m3u8' });
        expect(extractJsonString('{"contentUrl" : "https:\\/\\/cdn.test\\/trailer.mp4"}', 'contentUrl')).toBe(
            'https://cdn.test/trailer.mp4',
        );
    });

    test('AventertainmentsComCrawler: first JS stream beats <source>, samples and title cleanup', () => {
        const both = 'var a = { src: "https://cdn.test/one.m3u8?k=1" }; <source src="https://cdn.test/two.m3u8" />';
        expect(extractAventertainmentsStream(both)).toBe('https://cdn.test/one.m3u8?k=1');
        expect(extractAventertainmentsStream('<source src="https://cdn.test/only.m3u8" />')).toBe(
            'https://cdn.test/only.m3u8',
        );
        const sample = '<a href="https://www.aventertainments.com/newdlsample.aspx?id=1.mp4">';
        expect(extractAventertainmentsSamples(sample)).toEqual([
            'https://www.aventertainments.com/newdlsample.aspx?id=1.mp4',
        ]);
        expect(aventertainmentsTitle('<div class="top-title">Item #:ABC-123</div><h2>Star Name&nbsp;<')).toBe(
            'ABC-123 - Star Name',
        );
    });

    test('BangbrosComCrawler: trailer media from page and trailer URL gate', () => {
        expect(isBangbrosTrailerUrl('https://www.bangbros.com/video123/some-title')).toBe(true);
        expect(isBangbrosTrailerUrl('https://members.bangbros.com/product/1/movie/2')).toBe(false);
        expect(extractBangbrosTrailerMedia("var videoLink = 'https://cdn.bb.test/t.mp4';")).toBe(
            'https://cdn.bb.test/t.mp4',
        );
        expect(extractBangbrosTrailerMedia('<source src="//cdn.bb.test/trailerx/t.mp4" type=\'video/mp4\' />')).toBe(
            'https://cdn.bb.test/trailerx/t.mp4',
        );
    });

    test('BangComCrawler: JSON-LD preview, zip, and best stream file', () => {
        const html = [
            '<script type="application/ld+json">{"@type":"VideoObject","name":"Title A","contentUrl":"https://cdn.test/preview.mp4"}</script>',
            '<a href="https://photos.test/set/pics.zip?x=1">zip</a>',
            '<div data-videoplayer-video-value="{&quot;files&quot;:[{&quot;url&quot;:&quot;https://cdn.test/v_720p.mp4&quot;},{&quot;url&quot;:&quot;https://cdn.test/v_1080p.mp4&quot;}]}"></div>',
        ].join('\n');
        expect(parseBangComVideoObject(html)).toEqual({ contentUrl: 'https://cdn.test/preview.mp4', name: 'Title A' });
        expect(parseBangComZip(html)).toBe('https://photos.test/set/pics.zip?x=1');
        expect(pickBestBangComFile(parseBangComFiles(html))?.url).toBe('https://cdn.test/v_1080p.mp4');
    });
});

describe('parity_h2: batch 1 spec overrides', () => {
    test('BigholestubeCom: offline only when neither player box nor source is present', () => {
        const spec = getPluginSpec('hoster', 'BigholestubeCom');
        expect(spec._jd).toBe('hoster/BigholestubeCom.java:91-94');
        const online =
            '<div id="playerbox"></div><video><source type="video/mp4" src="https://cdn.test/bh.mp4"></video>';
        expect(matchesOfflineSpec(online, spec.offlineRegexes)).toBe(false);
        expect(runSpecRegexes(online, spec.regexes, 'https://bigholestube.com/clip/')).toEqual([
            'https://cdn.test/bh.mp4',
        ]);
        expect(matchesOfflineSpec('<html>removed</html>', spec.offlineRegexes)).toBe(true);
    });

    test('DirtyshipCom: a page with class="video_player" is online, not offline', () => {
        const spec = getPluginSpec('hoster', 'DirtyshipCom');
        const online = '<div class="video_player"><script>var s="https://cdn.test/ds/clip.mp4";</script></div>';
        expect(matchesOfflineSpec(online, spec.offlineRegexes)).toBe(false);
        expect(runSpecRegexes(online, spec.regexes, 'https://dirtyship.com/clip/')).toEqual([
            'https://cdn.test/ds/clip.mp4',
        ]);
        expect(matchesOfflineSpec('<div class="actor">no video</div>', spec.offlineRegexes)).toBe(true);
    });

    test('BiguzNet: source tag with mp4/flv type in single or double quotes', () => {
        const spec = getPluginSpec('hoster', 'BiguzNet');
        expect(spec._jd).toBe('hoster/BiguzNet.java:125-125');
        const html = '<video><source src="https://cdn.test/bz/a.mp4" type=\'video/mp4\'></video>';
        expect(runSpecRegexes(html, spec.regexes, 'https://biguz.net/video/?id=1')).toEqual([
            'https://cdn.test/bz/a.mp4',
        ]);
        expect(matchesOfflineSpec('This video was suspended', spec.offlineRegexes)).toBe(true);
    });

    test('CollectionofbestpornCom: 1080p beats 720p, HD label and /dl/ fallback', () => {
        const spec = getPluginSpec('hoster', 'CollectionofbestpornCom');
        const page = 'https://collectionofbestporn.com/video/clip.html';
        const tags =
            '<source src="https://cdn.test/cb/720.mp4" res="720">\n<source src="https://cdn.test/cb/1080.mp4" res="1080">';
        expect(extractVideoFromSpecHtml(tags, page, spec)?.url).toBe('https://cdn.test/cb/1080.mp4');
        const hd = "player({file: 'https://cdn.test/cb/hd.mp4', label: 'HD'})";
        expect(extractVideoFromSpecHtml(hd, page, spec)?.url).toBe('https://cdn.test/cb/hd.mp4');
        const dl = '<a href="https://dl.cdn.test/dl/abc123&amp;x=1">download</a>';
        expect(runSpecRegexes(dl, spec.regexes, page)).toEqual(['https://dl.cdn.test/dl/abc123']);
    });

    test('EfuktCom: file:/url: player config fallback after the source tag', () => {
        const spec = getPluginSpec('hoster', 'EfuktCom');
        const page = 'https://efukt.com/123clip.html';
        expect(runSpecRegexes('jwplayer({ file: "https://cdn.test/ef/clip.mp4" })', spec.regexes, page)).toEqual([
            'https://cdn.test/ef/clip.mp4',
        ]);
        expect(runSpecRegexes('<source src="https://cdn.test/ef/a.mp4" type="video/mp4"', spec.regexes, page)).toEqual([
            'https://cdn.test/ef/a.mp4',
        ]);
    });
});

describe('parity_h2: batch 1 standalone ports', () => {
    test('BiguzNet: escape() challenge sets ct_headless and verify cookies', () => {
        const jar = new CookieJar();
        expect(setBiguzAntiBotCookies('<script>escape("ab12cd34")</script>', jar)).toBe(true);
        expect(jar.get('verify')).toBe('ab12cd34');
        expect(jar.get('ct_headless')).toBe(encodeURIComponent(btoa('ab12cd34:false')));
        expect(setBiguzAntiBotCookies('<html>plain</html>', new CookieJar())).toBe(false);
    });

    test('BitpornoCom: JSON sources prefer "Source", else highest label; <source> tag and confirm form fallbacks', () => {
        const exact =
            "<script>sources: [{file: 'https://cdn.test/bp/source.mp4', label: 'Source'}, {file: 'https://cdn.test/bp/1080.mp4', label: '1080p'}]</script>";
        expect(pickBitpornoSourcesJson(exact)).toBe('https://cdn.test/bp/source.mp4');
        const numeric =
            '<script>{"sources":[{"file":"https://cdn.test/bp/360.mp4","label":"360p"},{"file":"https://cdn.test/bp/1080.mp4","label":"1080p HD"}]}</script>';
        expect(pickBitpornoSourcesJson(numeric)).toBe('https://cdn.test/bp/1080.mp4');
        const tags =
            '<source src="https://cdn.test/bp/a.mp4" data-res="480p" />\n<source src="https://cdn.test/bp/b.mp4" data-res="720" />';
        expect(pickBitpornoSourceTags(tags)).toBe('https://cdn.test/bp/b.mp4');
        const form = bitpornoFormRequest(
            '<form action="/embed/x" method="post"><input type="image" name="confirm" value="ok"></form>',
            'https://www.bitporno.to/embed/x',
        );
        expect(form?.url.toString()).toBe('https://www.bitporno.to/embed/x');
        expect(form?.params.get('confirm.x')).toBe('62');
        expect(form?.params.get('confirm.y')).toBe('70');
    });

    test('BoysfoodCom: embed id must match the video page link it points to', () => {
        const page = 'https://www.boysfood.com/embed/12345';
        expect(findBoysfoodVideoUrl('<a href="/videos/12345/some-clip">x</a>', '12345', page)).toBe(
            'https://www.boysfood.com/videos/12345/some-clip',
        );
        expect(findBoysfoodVideoUrl('<a href="/videos/999/other">x</a>', '12345', page)).toBeNull();
    });

    test('BurningCamelCom: createPlayer token is appended to the media URL', () => {
        const html =
            '<script>createPlayer("https://burningcamel.com/media/videos/a.mp4","http://cdn.test/x","TOKEN1");</script>';
        expect(findBurningCamelDirectUrl(html)).toBe(
            'https://burningcamel.com/media/videos/a.mp4?start=0&id=videoplayer&client=FLASH%20WIN%2010,3,181,26&version=4.2.95&width=662&token=TOKEN1',
        );
        expect(findBurningCamelDirectUrl('<a href="https://burningcamel.com/media/videos/b.mp4\'">')).toBe(
            'https://burningcamel.com/media/videos/b.mp4',
        );
    });

    test('CloudbateCom: AJAX video snippet <source> with mp4 or flv type', () => {
        expect(findCloudbateSource('<source src="https://cdn.test/cl/v.mp4" type="video/mp4">')).toBe(
            'https://cdn.test/cl/v.mp4',
        );
    });

    test('CumcamsCc: API player snippet HLS source', () => {
        expect(
            findCumcamsHls(
                '<video><source src="https://cdn.test/cc/index.m3u8?t=1" type="application/x-mpegURL"></video>',
            ),
        ).toBe('https://cdn.test/cc/index.m3u8?t=1');
    });

    test('DefineBabeCom: first get_video quality path and video id fallbacks', () => {
        expect(
            findDefineBabeQualityPath(
                '<a href="/player/get_video.php?q=1080p">a</a><a href="/player/get_video.php?q=720p">b</a>',
            ),
        ).toBe('/player/get_video.php?q=1080p');
        expect(getDefineBabeVideoId('<script>video_id=987</script>')).toBe('987');
        expect(getDefineBabeVideoId("<script>'video_id' : 4321</script>")).toBe('4321');
    });

    test('DesihoesCom: encrypted vid_files blob decrypts to the highest-resolution mp4', () => {
        const vitem = 'seedA.seedB';
        const [p0, p1] = vitem.split('.');
        if (!p0 || !p1) throw new Error('Invalid fixture');
        const key = createHash('sha256').update(p0).digest('hex').slice(0, 32);
        const iv = createHash('sha256').update(p1).digest('hex').slice(0, 16);
        const encrypt = (plain: string): string => {
            const c = createCipheriv('aes-256-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
            const cipher = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
            return Buffer.from(cipher.toString('base64'), 'latin1').toString('base64');
        };
        const low = encrypt('https://cdn.test/ds/360.mp4');
        const high = encrypt('https://cdn.test/ds/720.mp4');
        const html = `<script>var vitem = "${vitem}";\nlet vid_files = '{"vid_files":[{"res":"360","src":"${low}"},{"res":"720","src":"${high}"},]}';</script>`;
        expect(findDesihoesEncryptedUrl(html)).toBe('https://cdn.test/ds/720.mp4');
        expect(decryptDesihoesSrc(high, 'bad.seed')).toBeNull();
    });

    test('EvilAngelCom: anonymous trailer path (highest quality) and player host/title', () => {
        const html =
            'file="/media/trailers/clip_720.mp4" size="720p" file="/media/trailers/clip_2160.mp4" size="2160p"';
        expect(findEvilangelTrailerPath(html)).toBe('/media/trailers/clip_2160.mp4');
        expect(
            parseEvilangelPlayerOptions(
                'ScenePlayerOptions = {"playerOptions":{"host":"https://trailers.test","sceneTitle":"Clip"}};window.x',
            ),
        ).toEqual({ host: 'https://trailers.test', sceneTitle: 'Clip' });
    });
});

describe('parity_h2: batch 2 spec overrides', () => {
    test('FlyflvCom: single-quoted file key beats the source tag, relative source and var fileUrl', () => {
        const spec = getPluginSpec('hoster', 'FlyflvCom');
        expect(spec._jd).toBe('hoster/FlyflvCom.java:103-111');
        const page = 'https://www.flyflv.com/movies/1234/some-title';
        const jw = "jwplayer({'file': 'https://cdn.flv.test/fly/a.mp4', 'label': 'x'});";
        const both = `${jw}<source src="https://cdn.flv.test/fly/b.mp4">`;
        expect(runSpecRegexes(both, spec.regexes, page)[0]).toBe('https://cdn.flv.test/fly/a.mp4');
        expect(runSpecRegexes('<source src="/fly/b.mp4">', spec.regexes, page)).toEqual([
            'https://www.flyflv.com/fly/b.mp4',
        ]);
        expect(runSpecRegexes('var fileUrl = "https://cdn.flv.test/fly/c.mp4";', spec.regexes, page)).toEqual([
            'https://cdn.flv.test/fly/c.mp4',
        ]);
    });

    test('FreeFuckVidzCom: quality keys are tried in JD order (720p first, then 480p ... trailer)', () => {
        const spec = getPluginSpec('hoster', 'FreeFuckVidzCom');
        expect(spec._jd).toBe('hoster/FreeFuckVidzCom.java:95-101, 137-143');
        const page = 'https://www.freefuckvidz.com/free-porn/123';
        const mixed = '"low":"https://cdn.ff.test/ff/low.mp4","720p",url:"https://cdn.ff.test/ff/720.mp4"';
        expect(runSpecRegexes(mixed, spec.regexes, page)[0]).toBe('https://cdn.ff.test/ff/720.mp4');
        expect(runSpecRegexes('"low":"https://cdn.ff.test/ff/low.mp4"', spec.regexes, page)).toEqual([
            'https://cdn.ff.test/ff/low.mp4',
        ]);
        expect(matchesOfflineSpec('<span>Removed from Free Fuck</span>', spec.offlineRegexes)).toBe(true);
    });

    test('FuqerCom: source tag URL is group 1 (quote-free), double and single quotes', () => {
        const spec = getPluginSpec('hoster', 'FuqerCom');
        expect(spec._jd).toBe('hoster/FuqerCom.java:111-111');
        const page = 'https://www.fuqer.com/videos/some-title-123.html';
        expect(
            runSpecRegexes('<source src="https://cdn.fq.test/fq/a.mp4" type="video/mp4">', spec.regexes, page),
        ).toEqual(['https://cdn.fq.test/fq/a.mp4']);
        expect(
            runSpecRegexes("<source src='https://cdn.fq.test/fq/b.mp4' type='video/mp4'>", spec.regexes, page),
        ).toEqual(['https://cdn.fq.test/fq/b.mp4']);
    });
});

describe('parity_h2: batch 2 standalone ports', () => {
    test('FypttTo: embed link is entity-decoded, media from embed <source> or player.setup file', () => {
        const page = 'https://fyptt.to/123/some-clip/';
        const html = '<div data-src-no-ap="https://player.fyptt.test/embed?fileid=77&amp;x=1"></div>';
        const embed = findFypttEmbedUrl(html, page);
        expect(embed).toBe('https://player.fyptt.test/embed?fileid=77&x=1');
        expect(findFypttMediaUrl('<video><source src="https://cdn.fyptt.test/f/77.m3u8"></video>', embed ?? '')).toBe(
            'https://cdn.fyptt.test/f/77.m3u8',
        );
        expect(findFypttMediaUrl('<script>player.setup({file: "/rel/9.mp4"})</script>', embed ?? '')).toBe(
            'https://player.fyptt.test/rel/9.mp4',
        );
        expect(findFypttEmbedUrl('<p>no player</p>', page)).toBeUndefined();
    });

    test('FreeViewMoviesCom: embed page links the /videos/<id>/<slug> page; mp4 from source or contentUrl', () => {
        const embedHtml = '<a href="https://www.freeviewmovies.com/videos/123/clip-one/">x</a><a href="/videos/999/x">';
        expect(findFreeViewVideoLink(embedHtml, '123')).toBe('https://www.freeviewmovies.com/videos/123/clip-one');
        expect(findFreeViewVideoLink('<a href="/videos/999/other-clip">', '123')).toBeUndefined();
        expect(
            findFreeViewMediaUrl('<source src="https://media.freeviewmovies.test/v/123.mp4" type="video/mp4">'),
        ).toBe('https://media.freeviewmovies.test/v/123.mp4');
        expect(findFreeViewMediaUrl('{"@type":"VideoObject","contentUrl": "https://cdn.test/fv/123.mp4"}')).toBe(
            'https://cdn.test/fv/123.mp4',
        );
    });

    test('GirlfriendvideosCom: old flv page rebuilds /videos/ URL from members path, else first mp4 link', () => {
        const req = 'https://www.girlfriendvideos.com/members/a/bcd-slug/123.php';
        const flvPage = 'https://www.girlfriendvideos.com/members/a/bcd-slug/123.php';
        expect(findGirlfriendvideosUrl('<param file=a/bcd-slug/123.flv"/>', flvPage, req)).toBe(
            'http://girlfriendvideos.com/videos/a/bcd-slug/123.flv',
        );
        expect(findGirlfriendvideosUrl('"/videos/a/bcd-slug/456.mp4"', flvPage, req)).toBe(
            'https://www.girlfriendvideos.com/videos/a/bcd-slug/456.mp4',
        );
        expect(findGirlfriendvideosUrl('<p>nothing</p>', flvPage, req)).toBeUndefined();
    });

    test('GotpornCom: request is always /video/video-<id>; mp4 is the typed source (entities decoded)', () => {
        expect(gotpornCanonicalUrl('https://www.gotporn.com/some-slug/video-12345')).toBe(
            'http://www.gotporn.com/video/video-12345',
        );
        expect(gotpornCanonicalUrl('https://gotporn.com/video/67890/')).toBe(
            'http://www.gotporn.com/video/video-67890',
        );
        expect(findGotpornMp4('<source "https://cdn.gp.test/g/1.mp4?a=1&amp;b=2" type="video/mp4">')).toBe(
            'https://cdn.gp.test/g/1.mp4?a=1&b=2',
        );
        expect(findGotpornMp4('<a href="https://cdn.gp.test/g/2.mp4">no type</a>')).toBeUndefined();
    });
});

describe('parity_h2: JD spec overrides run through the jd_video_spec engine', () => {
    test('HdsexOrg: HLS source wins; a bare video-title no longer leaks into the stream fallback', () => {
        const spec = getPluginSpec('hoster', 'HdsexOrg');
        expect(spec._jd).toBe('hoster/HdsexOrg.java:135-135');
        const page = 'https://hdsex.org/video/123';
        const hls =
            '<h1 video-title="Some Clip"></h1><source src="https://cdn.hdsex.test/a/master.m3u8" type="application/x-mpegURL">';
        expect(extractVideoFromSpecHtml(hls, page, spec)?.url).toBe('https://cdn.hdsex.test/a/master.m3u8');
        expect(extractVideoFromSpecHtml('<h1 video-title="Some Clip"></h1>', page, spec)).toBeNull();
    });

    test('HotscopeTv: JSON-LD contentUrl is the stream', () => {
        const spec = getPluginSpec('hoster', 'HotscopeTv');
        const html = '{"@type":"VideoObject","name":"x","contentUrl":"https://cdn.hotscope.test/v/1.mp4"}';
        expect(extractVideoFromSpecHtml(html, 'https://hotscope.tv/video/abc', spec)?.url).toBe(
            'https://cdn.hotscope.test/v/1.mp4',
        );
    });

    test('JavynowCom: x-mpegURL source tag is the HLS stream', () => {
        const spec = getPluginSpec('hoster', 'JavynowCom');
        const html = "<video><source src='https://cdn.javynow.test/p/index.m3u8' type='application/x-mpegURL'></video>";
        expect(extractVideoFromSpecHtml(html, 'https://javynow.com/video/abc/', spec)?.url).toBe(
            'https://cdn.javynow.test/p/index.m3u8',
        );
    });

    test('KamababaCom: self-hosted source tag or itemprop contentURL; pages without self-hosted video are offline', () => {
        const spec = getPluginSpec('hoster', 'KamababaCom');
        const page = 'https://www.kamababa.test/video/clip-1';
        const tag = '<div class="video-player"><source src="https://cdn.kamababa.test/c.mp4" type="video/mp4"></div>';
        expect(extractVideoFromSpecHtml(tag, page, spec)?.url).toBe('https://cdn.kamababa.test/c.mp4');
        const meta = '<div itemprop="contentURL" content="https://cdn.kamababa.test/d.mp4"></div>';
        const withMeta = `<script type="application/ld+json">{"@type":"schema.org/VideoObject"}</script>${meta}`;
        expect(extractVideoFromSpecHtml(withMeta, page, spec)?.url).toBe('https://cdn.kamababa.test/d.mp4');
        expect(matchesOfflineSpec('<p>embedded elsewhere</p>', spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec(tag, spec.offlineRegexes)).toBe(false);
    });

    test('ManHubCom: quoted file/video key, file: key and var url all resolve', () => {
        const spec = getPluginSpec('hoster', 'ManHubCom');
        const page = 'https://manhub.com/watch/1/';
        expect(extractVideoFromSpecHtml("jwplayer({'file': 'https://cdn.manhub.test/n.mp4'})", page, spec)?.url).toBe(
            'https://cdn.manhub.test/n.mp4',
        );
        expect(extractVideoFromSpecHtml('player({ file: "https://cdn.manhub.test/m.mp4" })', page, spec)?.url).toBe(
            'https://cdn.manhub.test/m.mp4',
        );
        expect(extractVideoFromSpecHtml('var url = "https://cdn.manhub.test/o.mp4";', page, spec)?.url).toBe(
            'https://cdn.manhub.test/o.mp4',
        );
        expect(
            extractVideoFromSpecHtml('<source src="https://cdn.manhub.test/s.mp4" type="video/mp4">', page, spec)?.url,
        ).toBe('https://cdn.manhub.test/s.mp4');
    });
});

describe('parity_h2: JD best-quality source picks', () => {
    test('pickBestJdSource: highest label wins, .m3u8 and unreadable labels skipped, first wins ties', () => {
        const js =
            "[{file:'https://c.test/480.mp4',label:480},{file:'https://c.test/1080.mp4',label:'1080p'},{file:'https://c.test/x.m3u8',label:2160}]";
        expect(pickBestJdSource(jsSourceEntries(js, 'file'))).toBe('https://c.test/1080.mp4');
        expect(
            pickBestJdSource(jsSourceEntries("[{file:'a.mp4',label:720},{file:'b.mp4',label:'720p'}]", 'file')),
        ).toBe('a.mp4');
        expect(pickBestJdSource(jsSourceEntries("[{file:'a.mp4',label:'720'}]", 'file'))).toBeUndefined();
        const full = "[{file:'https://c.test/a.mp4',label:'full'},{file:'https://c.test/b.mp4',label:'720p'}]";
        expect(pickBestJdSource(jsSourceEntries(full, 'file'))).toBe('https://c.test/b.mp4');
        expect(pickBestJdSource(jsSourceEntries(full, 'file'), true)).toBe('https://c.test/a.mp4');
    });

    test('jsonSourceEntries reads JSON arrays by key', () => {
        const list = schema.parse(
            '[{"src":"https://c.test/a.mp4","label":"480p"},{"src":"https://c.test/b.mp4","label":1080}]',
        );
        expect(pickBestJdSource(jsonSourceEntries(list, 'src'))).toBe('https://c.test/b.mp4');
    });

    test('HogTv: best sources entry, else og:video', () => {
        const page = 'https://hog.tv/video/123_slug';
        const sources =
            "<script>sources: [{file:'https://cdn.hog.test/360.mp4',label:'360p'},{file:'https://cdn.hog.test/1080.mp4',label:'1080p'}]</script>";
        expect(pickHogTvStaticUrl(sources, page)).toBe('https://cdn.hog.test/1080.mp4');
        expect(pickHogTvStaticUrl('<meta property="og:video" content="https://cdn.hog.test/og.mp4">', page)).toBe(
            'https://cdn.hog.test/og.mp4',
        );
        expect(pickHogTvStaticUrl('<p>nothing</p>', page)).toBeUndefined();
    });

    test('HqwoCc: best play() entry, else highest-height protocol-relative mp4 on the page scheme', () => {
        const page = 'https://hqwo.cc/runplayer/x';
        expect(
            pickHqwoSource(
                "play([{file:'https://cdn.hqwo.test/a.mp4',label:'360p'},{file:'https://cdn.hqwo.test/b.mp4',label:'720p'}])",
                page,
            ),
        ).toBe('https://cdn.hqwo.test/b.mp4');
        expect(
            pickHqwoSource('<source src="//cdn.hqwo.test/x/360.mp4"><source src="//cdn.hqwo.test/x/1080.mp4">', page),
        ).toBe('https://cdn.hqwo.test/x/1080.mp4');
    });

    test('HypnotubeCom: the largest sizes attribute wins, first tag on ties', () => {
        const html =
            '<source src="https://cdn.hyp.test/a-360.mp4" type="video/mp4" sizes=\'360\'>' +
            '<source src="https://cdn.hyp.test/a-720.mp4" type="video/mp4" sizes=\'720\'>' +
            '<source src="https://cdn.hyp.test/a-480.mp4" type="video/mp4" sizes=\'480\'>';
        expect(pickHypnotubeSource(html, 'https://hypnotube.com/video/x-1.html')).toBe(
            'https://cdn.hyp.test/a-720.mp4',
        );
    });

    test('JavhdCom: best labelled player_api src; HLS skipped', () => {
        const json = {
            id: 1,
            sources: [
                { src: 'https://cdn.javhd.test/a-480.mp4', label: '480p' },
                { src: 'https://cdn.javhd.test/a-1080.mp4', label: '1080p' },
                { src: 'https://cdn.javhd.test/a.m3u8', label: 2160 },
            ],
        };
        expect(pickJavhdSource(json)).toBe('https://cdn.javhd.test/a-1080.mp4');
    });

    test('JizzbunkerCom: sources list, then sources.push fallback', () => {
        const page = 'https://jizzbunker.com/en/1/a.html';
        expect(pickJizzbunkerSource("var sources: [{file:'https://cdn.jz.test/1080.mp4',label:'1080p'}]", page)).toBe(
            'https://cdn.jz.test/1080.mp4',
        );
        expect(pickJizzbunkerSource("sources.push({type:'video/mp4',src:'https://cdn.jz.test/p.mp4'})", page)).toBe(
            'https://cdn.jz.test/p.mp4',
        );
    });

    test('MilfzrCom: full beats 1080p; //videos-up links are moved to milfzr.com', () => {
        const page = 'https://milfzr.com/slug/';
        const list =
            "sources: [{file:'https://cdn.milfzr.test/a-1080.mp4',label:'1080p'},{file:'https://cdn.milfzr.test/a-full.mp4',label:'full'}]";
        expect(pickMilfzrSource(list, page)).toBe('https://cdn.milfzr.test/a-full.mp4');
        expect(pickMilfzrSource("sources: [{file:'//videos-up/b.mp4',label:'720p'}]", page)).toBe(
            'https://milfzr.com/videos-up/b.mp4',
        );
    });

    test('KinkCom: highest trailer resolution from the data-setup JSON (entities decoded)', () => {
        const setup =
            '{&quot;title&quot;:&quot;Clip&quot;,&quot;trailer&quot;:{&quot;sources&quot;:[' +
            '{&quot;resolution&quot;:480,&quot;url&quot;:&quot;https://cdn.kink.test/480.mp4&quot;},' +
            '{&quot;resolution&quot;:1080,&quot;url&quot;:&quot;https://cdn.kink.test/1080.mp4&quot;}]}}';
        expect(pickKinkTrailer(`<div data-setup="${setup}"></div>`)).toEqual({
            url: 'https://cdn.kink.test/1080.mp4',
            title: 'Clip',
        });
    });

    test('JulesjordanCom: widest trial movie entry; trial URL built from a members URL', () => {
        const page = 'https://www.julesjordan.com/trial/movies/x.html';
        const movies =
            'movie["a"]["b"] = {"movie_width": 640, "path": "https://cdn.jules.test/t640.mp4"};' +
            'movie["a"]["c"] = {"movie_width": 1280, "path": "https://cdn.jules.test/t1280.mp4"};';
        expect(pickJulesTrailer(movies, page)).toBe('https://cdn.jules.test/t1280.mp4');
        expect(pickJulesTrailer('<source data-bitrate="trailer" src="https://cdn.jules.test/tr.mp4">', page)).toBe(
            'https://cdn.jules.test/tr.mp4',
        );
        expect(julesTrialUrl('https://www.julesjordan.com/members/movies/slug.html')).toBe(
            'https://www.julesjordan.com/trial/movies/slug.html',
        );
    });
});

describe('parity_h2: multi-step ports', () => {
    test('HentaiDudeCom: nonce from the page script, cdn index link from the AJAX answer', () => {
        expect(extractHentaiDudeNonce("action: 'msv-get-sources',\n    id: '4242',\n    nonce: 'ABCdef12'")).toEqual({
            id: '4242',
            nonce: 'ABCdef12',
        });
        const answer =
            '{"success":true,"data":["https:\\/\\/evil.test\\/x.mp4","https:\\/\\/cdn3.hentaidude.com\\/index.m3u8?t=1"]}';
        expect(pickHentaiDudeCdnUrl(answer)).toBe('https://cdn3.hentaidude.com/index.m3u8?t=1');
    });

    test('HoodAmateursCom: plain http <file> from config.php, CDATA allowed', () => {
        expect(extractHoodConfigFile('<config><file><![CDATA[http://cdn.hood.test/v/12.mp4]]></file></config>')).toBe(
            'http://cdn.hood.test/v/12.mp4',
        );
        expect(extractHoodConfigFile('<config><file>https://cdn.hood.test/v/12.mp4</file></config>')).toBeUndefined();
    });

    test('HighpornNetCrawler: base58 play URL round trip, file item, data-src ids, javhub buttons', () => {
        const playAlphabet = '789ABCDEFGHJKLNMPQRSTUVWX23456YZabcdefghijkmnopqrstuvwxyz1';
        const url = 'https://cdn.highporn.test/v/1.mp4';
        const encoded = base58Encode(new TextEncoder().encode(url), playAlphabet);
        expect(decodeHighpornPlayUrl(encoded)).toBe(url);
        expect(new TextDecoder().decode(base58Decode(encoded, playAlphabet))).toBe(url);
        expect(extractHighpornFileUrl('<script>{"file": "https://cdn.highporn.test/f/clip.mp4?x=1"}</script>')).toBe(
            'https://cdn.highporn.test/f/clip.mp4?x=1',
        );
        expect(extractHighpornIds('<a data-src="abc123" class="x"></a><a data-src = "def456"></a>')).toEqual([
            'abc123',
            'def456',
        ]);
        expect(extractJavhubButtons('<button class="playbtn" data-src="qq11">HD <b>720p</b></button>')).toEqual([
            { id: 'qq11', label: 'HD 720p' },
        ]);
    });
});

describe('parity_h2: batch 4 spec overrides (JD static fidelity)', () => {
    const page = 'https://www.site.test/video/clip-1';

    test('NaughtyamericaCom: free trailer path needs no cookies (JD allowCookieLoginOnly=false)', () => {
        expect(getPluginSpec('hoster', 'NaughtyamericaCom').cookieLoginOnly).toBe(false);
    });

    test('NaughtymachinimaCom: highest _NNNp.mp4 wins regardless of source order', () => {
        const spec = getPluginSpec('hoster', 'NaughtymachinimaCom');
        const html =
            '<source src="https://cdn.nm.test/media/videos/a_360p.mp4"><source src="https://cdn.nm.test/media/videos/a_1080p.mp4">';
        expect(extractVideoFromSpecHtml(html, page, spec)?.url).toBe('https://cdn.nm.test/media/videos/a_1080p.mp4');
    });

    test('NubilefilmsCom: <source> inside the tubeThumbVideo block, protocol-relative made absolute', () => {
        const spec = getPluginSpec('hoster', 'NubilefilmsCom');
        const html =
            '<video id="tubeThumbVideo_42" poster="p"><source src="//cdn.nub.test/v/42.mp4" type="video/mp4"></video>' +
            '<video id="other"><source src="https://evil.test/x.mp4" type="video/mp4"></video>';
        expect(runSpecRegexes(html, spec.regexes, page)).toEqual(['https://cdn.nub.test/v/42.mp4']);
    });

    test('PimpRollHostedTube: quality keys tried 1080p first even when listed later', () => {
        const spec = getPluginSpec('hoster', 'PimpRollHostedTube');
        const html = '{"720p":"https://a.pr.test/720.mp4","1080p":"https://a.pr.test/1080.mp4"}';
        expect(runSpecRegexes(html, spec.regexes, page)[0]).toBe('https://a.pr.test/1080.mp4');
    });

    test('PoopeegirlsCom: JS file key beats og:video (JD regex order)', () => {
        const spec = getPluginSpec('hoster', 'PoopeegirlsCom');
        const html =
            '<meta property="og:video" content="https://cdn.pp.test/og.mp4">' +
            "<script>jw({'file': 'https://cdn.pp.test/file.mp4'})</script>";
        expect(extractVideoFromSpecHtml(html, page, spec)?.url).toBe('https://cdn.pp.test/file.mp4');
    });

    test('PornCom: 720p entry chosen before 240p', () => {
        const spec = getPluginSpec('hoster', 'PornCom');
        const html = '240p",url:"https://cdn.porn.test/240.mp4" 720p",url:"https://cdn.porn.test/720.mp4"';
        expect(runSpecRegexes(html, spec.regexes, page)[0]).toBe('https://cdn.porn.test/720.mp4');
    });

    test('PornhdCom: "1080p" JSON key first, <source label> fallback for 480p', () => {
        const spec = getPluginSpec('hoster', 'PornhdCom');
        const both = '"720p":"https://cdn.hd.test/720.mp4","1080p":"https://cdn.hd.test/1080.mp4"';
        expect(runSpecRegexes(both, spec.regexes, page)[0]).toBe('https://cdn.hd.test/1080.mp4');
        const label = '<source src="https://cdn.hd.test/480.mp4" type="video/mp4" label=\'480p\'>';
        expect(runSpecRegexes(label, spec.regexes, page)[0]).toBe('https://cdn.hd.test/480.mp4');
    });

    test('PornHostCom: cdn link extracted; offline unless the report button is present', () => {
        const spec = getPluginSpec('hoster', 'PornHostCom');
        const ok = '<a class="report button">r</a> "https://cdn3.dl.pornhost.com/ab/c.mp4"';
        expect(runSpecRegexes(ok, spec.regexes, page)).toEqual(['https://cdn3.dl.pornhost.com/ab/c.mp4']);
        expect(matchesOfflineSpec(ok, spec.offlineRegexes)).toBe(false);
        expect(matchesOfflineSpec('<div>nothing here</div>', spec.offlineRegexes)).toBe(true);
    });

    test('PornoneCom: flashvars.videoUrlHD2 first; deleted notice is offline', () => {
        const spec = getPluginSpec('hoster', 'PornoneCom');
        const html =
            'flashvars.videoUrlLow = "https://cdn.pone.test/low.mp4"; flashvars.videoUrlHD2 = "https://cdn.pone.test/hd.mp4";';
        expect(runSpecRegexes(html, spec.regexes, page)[0]).toBe('https://cdn.pone.test/hd.mp4');
        expect(matchesOfflineSpec('This video has been deleted', spec.offlineRegexes)).toBe(true);
    });

    test('PornosCc: JSON-LD contentUrl is the mp4', () => {
        const spec = getPluginSpec('hoster', 'PornosCc');
        const html = '<script type="application/ld+json">{"contentUrl" : "https://cdn.pornos.test/v.mp4"}</script>';
        expect(runSpecRegexes(html, spec.regexes, page)).toEqual(['https://cdn.pornos.test/v.mp4']);
    });
});

describe('parity_h2: batch 4 standalone ports', () => {
    test('OncamMe: var f array becomes the /filev.php URL', () => {
        expect(oncamFileUrl("<script>var f = ['1','2','srv','hash','999','a.mp4'];</script>")).toBe(
            '/filev.php?id=1&file_id=2&server=srv&hash=hash&expire=999&file=a.mp4',
        );
    });

    test('PorncideOnline: src_d base is played as base + /0', () => {
        expect(
            porncideStreamUrl(
                '<script>var src_d = "https://s.porn.test/v/abc";</script>',
                'https://porncide.online/video/x/y',
            ),
        ).toBe('https://s.porn.test/v/abc/0');
    });

    test('PornezNet: tallest _<height>.m3u8 wins', () => {
        expect(
            pickPornezHls(
                '"https://cdn.pz.test/a_480.m3u8" "https://cdn.pz.test/a_1080.m3u8" "https://cdn.pz.test/a_720.m3u8"',
            ),
        ).toBe('https://cdn.pz.test/a_1080.m3u8');
    });

    test('PornhexCom: highest label wins, key appended as ?h=', () => {
        const html =
            "videoSources = [{file: 'https://c.px.test/360.mp4', label: '360p'}, {src: 'https://c.px.test/720.mp4', res: 720, key: 'K1'}];";
        expect(pickPornhexSource(html)).toBe('https://c.px.test/720.mp4?h=K1');
    });

    test('PornlibCom: files.hq, else files.lq; title trimmed', () => {
        expect(
            pickPornlibFile(JSON.stringify({ title: ' Clip ', files: { hq: '', lq: 'https://cdn.pl.test/lq.mp4' } })),
        ).toEqual({
            url: 'https://cdn.pl.test/lq.mp4',
            title: 'Clip',
        });
        expect(pickPornlibFile('<html>')).toEqual({});
    });

    test('PorndoeCom: tallest mp4 link of payload.player.sources', () => {
        const payload = {
            payload: {
                player: {
                    sources: {
                        mp4: [
                            { height: 480, link: 'https://c.pd.test/480.mp4' },
                            { height: 1080, link: 'https://c.pd.test/1080.mp4' },
                            { height: 720, link: '' },
                        ],
                    },
                },
            },
        };
        expect(pickPorndoeMp4(payload)).toBe('https://c.pd.test/1080.mp4');
    });

    test('PorndigCom: largest official download; highest res in sources JSON', () => {
        const html =
            '<a href="https://porndig.com/download/x1" class="x"><span class="link_name">720p</span><span class="file_size">500 MB</span></a>' +
            '<a href="https://porndig.com/download/x2"><span class="link_name">1080p</span><span class="file_size">2 GB</span></a>';
        expect(pickOfficialDownload(html)?.url).toBe('https://porndig.com/download/x2');
        expect(
            pickSourcesJson(
                '[{"src":"https://c.dg.test/360.mp4","res":360,"label":"360p"},{"src":"https://c.dg.test/1080.mp4","res":1080,"label":"1080p"}]',
            ),
        ).toBe('https://c.dg.test/1080.mp4');
    });

    test('Porn3dxComCrawler: mediadelivery embeds only, no tag/avatar page links', () => {
        const html =
            '<a href="https://porn3dx.com/tag/someone" class="tag-artist">x</a>' +
            '<iframe src="https://iframe.mediadelivery.net/embed/1/aaa"></iframe>' +
            '<iframe src="https://iframe.mediadelivery.net/embed/1/bbb"></iframe>';
        expect(extractPorn3dxEmbeds(html)).toEqual([
            'https://iframe.mediadelivery.net/embed/1/aaa',
            'https://iframe.mediadelivery.net/embed/1/bbb',
        ]);
        expect(extractPorn3dxEmbeds('<a href="https://x.test/videos/embed/ab-12">v</a>')).toEqual([
            'https://x.test/videos/embed/ab-12',
        ]);
    });

    test('PlayhydraxCom: datas decrypt with IV = key[0:16]; picks the largest status-true source', () => {
        const key = createHash('md5').update('3:abc:55', 'utf8').digest('hex');
        const media = {
            mp4: {
                sources: [
                    { status: true, size: 1000, res_id: 7, sub: 'c1' },
                    { status: true, size: 5000, res_id: 9, sub: 'c2' },
                    { status: false, size: 9999, res_id: 1, sub: 'c1' },
                ],
                domains: ['a.ph.test', 'c2.ph.test'],
            },
        };
        const cipher = aesCtr(Buffer.from(JSON.stringify(media), 'utf8'), key).toString('latin1');
        const datas = JSON.stringify({ user_id: 3, slug: 'abc', md5_id: 55, media: cipher });
        const html = `<script>const datas = "${Buffer.from(datas, 'latin1').toString('base64')}"</script>`;
        expect(pickPlayhydraxSource(html)).toEqual({ domain: 'c2.ph.test', md5Id: '55', resId: 9, size: 5000 });
    });

    test('PlayhydraxCom: chunk URL token decodes back to the JD chunk path', () => {
        const src = { domain: 'x.test', md5Id: '55', resId: 9, size: 1234 };
        const url = playhydraxChunkUrl(src, 0);
        const token = url.split('/sora/1234/')[1];
        const inner = Buffer.from(required(token), 'base64').toString('ascii');
        const digits = Buffer.from([...'1234'].map((c) => c.charCodeAt(0) - 48));
        const key = createHash('md5').update(digits).digest('hex');
        const path = aesCtr(Buffer.from(inner, 'base64'), key).toString('utf8');
        expect(url.startsWith('https://x.test/sora/1234/')).toBe(true);
        expect(path).toBe('/mp4/55/9/1234/2097152/0');
    });

    test('PervcityCom: free trailer .mp4 link from a /trailers/ page', () => {
        expect(pervcityTrailerUrl('<source src="/trailers/abc-1.mp4">', 'https://pervcity.com/trailers/abc.html')).toBe(
            'https://pervcity.com/trailers/abc-1.mp4',
        );
    });
});

describe('parity_h2: batch 5 spec overrides', () => {
    test('RealGfPornCom: file:/source/param URLs resolve; paywall and deleted pages do not leak non-URL text', () => {
        const spec = getPluginSpec('hoster', 'RealGfPornCom');
        expect(spec._jd).toBe('hoster/RealGfPornCom.java:83-148');
        const page = 'https://www.realgfporn.test/videos/clip-1.html';
        expect(
            extractVideoFromSpecHtml("<script>jw({file: 'https://cdn.rgf.test/a.mp4'})</script>", page, spec)?.url,
        ).toBe('https://cdn.rgf.test/a.mp4');
        expect(extractVideoFromSpecHtml("<source src='https://cdn.rgf.test/s.mp4'>", page, spec)?.url).toBe(
            'https://cdn.rgf.test/s.mp4',
        );
        const paywall =
            '<h3 class="video_title">Clip</h3><div>Join Real Girlfriend to watch the full length video</div>';
        expect(extractVideoFromSpecHtml(paywall, page, spec)).toBeNull();
        expect(matchesOfflineSpec('<div class="deleted">gone</div>', spec.offlineRegexes)).toBe(true);
    });

    test('ShesFreakyCom: url: escape() and source tags only; friends-only message is not a URL', () => {
        const spec = getPluginSpec('hoster', 'ShesFreakyCom');
        expect(spec._jd).toBe('hoster/ShesFreakyCom.java:133-136');
        const page = 'https://www.shesfreaky.test/video/clip-123.html';
        expect(
            extractVideoFromSpecHtml("<script>url: escape('https://cdn.sf.test/v.mp4')</script>", page, spec)?.url,
        ).toBe('https://cdn.sf.test/v.mp4');
        expect(
            extractVideoFromSpecHtml('<video><source src="https://cdn.sf.test/s.mp4"></video>', page, spec)?.url,
        ).toBe('https://cdn.sf.test/s.mp4');
        const friends = 'You must be friends with <a href="/u/bob">Bob</a> to view this.';
        expect(extractVideoFromSpecHtml(friends, page, spec)).toBeNull();
    });

    test('SuperpornCom: only the typed <source> is a stream; global_url_video is a slug, not a URL', () => {
        const spec = getPluginSpec('hoster', 'SuperpornCom');
        expect(spec._jd).toBe('hoster/SuperpornCom.java:152-175');
        const page = 'https://www.superporn.test/video/clip-1';
        const html =
            '<script>global_url_video = "https://www.superporn.test/video/clip-1";</script><source src="https://cdn.sp.test/1.mp4" type="video/mp4">';
        expect(runSpecRegexes(html, spec.regexes, page)).toEqual(['https://cdn.sp.test/1.mp4']);
        expect(
            extractVideoFromSpecHtml(
                '<script>global_url_video = "https://www.superporn.test/video/clip-1";</script>',
                page,
                spec,
            ),
        ).toBeNull();
    });

    test('ServePornCom: url : key-suffixed and cdn player configs; "/videos/" broken source is offline', () => {
        const spec = getPluginSpec('hoster', 'ServePornCom');
        expect(spec._jd).toBe('hoster/ServePornCom.java:77-93');
        const page = 'https://www.serviporno.test/videos/clip-1/';
        const keyed = "jwplayer('p').setup({ url : 'https://v1.serviporno.test/videos/a.mp4?key=abc123' });";
        expect(extractVideoFromSpecHtml(keyed, page, spec)?.url).toBe(
            'https://v1.serviporno.test/videos/a.mp4?key=abc123',
        );
        expect(extractVideoFromSpecHtml("player.url : 'https://cdn1.serviporno.test/b/c.flv'", page, spec)?.url).toBe(
            'https://cdn1.serviporno.test/b/c.flv',
        );
        expect(matchesOfflineSpec('<source src="https:///videos/x.mp4">', spec.offlineRegexes)).toBe(true);
    });

    test('SexCakeCom: first mp4 source tag is the stream', () => {
        const spec = getPluginSpec('hoster', 'SexCakeCom');
        expect(spec._jd).toBe('hoster/SexCakeCom.java:127-127');
        const html =
            '<source src="https://cdn.sc.test/a.mp4" type="video/mp4"><source src="https://cdn.sc.test/b.mp4" type="video/mp4">';
        expect(extractVideoFromSpecHtml(html, 'https://www.sexcake.test/x-1.html', spec)?.url).toBe(
            'https://cdn.sc.test/a.mp4',
        );
    });

    test('SexbotCom: "contentUrl" wins over a preview <video> tag', () => {
        const spec = getPluginSpec('hoster', 'SexbotCom');
        expect(spec._jd).toBe('hoster/SexbotCom.java:150-150');
        const html =
            '<video src="https://cdn.sb.test/preview.mp4"></video><script>{"contentUrl":"https://cdn.sb.test/full.mp4"}</script>';
        expect(extractVideoFromSpecHtml(html, 'https://sexbot.test/video/1/x', spec)?.url).toBe(
            'https://cdn.sb.test/full.mp4',
        );
    });
});

describe('parity_h2: batch 5 standalone ports', () => {
    test('PornsocketCom: embed page links the real /video/<id>/<slug> page', () => {
        expect(pornsocketVideoPage('<a href="https://www.pornsocket.test/video/777/some-title">x</a>')).toBe(
            'https://www.pornsocket.test/video/777/some-title',
        );
        expect(pornsocketVideoPage('<div>no link</div>')).toBeUndefined();
    });

    test('SexbotCom: embed hop only accepts a /video/ link carrying the embed id', () => {
        expect(sexbotVideoPath('<a href="/video/555/clip-name">x</a>', '555')).toBe('/video/555/clip-name');
        expect(sexbotVideoPath('<a href="/video/555/clip-name">x</a>', '999')).toBeUndefined();
    });

    test('PornxpNet: tallest <height>.mp4 rung wins; rungs without a height are ignored', () => {
        const html =
            '<source src="https://cdn.px.test/v/480.mp4" type="video/mp4">' +
            '<source src="https://cdn.px.test/v/1080.mp4" type="video/mp4">' +
            '<source src="https://cdn.px.test/v/720.mp4?x=1" type="video/mp4">' +
            '<source src="https://cdn.px.test/v/best.mp4" type="video/mp4">';
        expect(pickPornxpSource(html, 'https://pornxp.test/videos/1')).toBe('https://cdn.px.test/v/1080.mp4');
        expect(pickPornxpSource('<div>none</div>', 'https://pornxp.test/videos/1')).toBeUndefined();
        expect(pornxpTitle('<div class="player_details"><h1>Some &amp; Title </h1></div>')).toBe('Some & Title');
    });

    test('RecurbateCom: video id, official link, token and stream preference', () => {
        expect(recurbateVideoId('https://recu.me/someone/video/12345/play')).toBe('12345');
        expect(recurbateVideoId('https://recurbate.com/play.php?video=999')).toBe('999');
        expect(recurbateDownloadPath('<a href="/video/12345/download">x</a>')).toBe('/video/12345/download');
        expect(recurbateToken('<div data-token="abc123" data-video-id="5">')).toBe('abc123');
        const api =
            '<source src="https://cdn.rc.test/m.m3u8" type="application/x-mpegURL"><source src="https://cdn.rc.test/a.mp4" type="video/mp4"/>';
        expect(recurbateStreamUrl(api)).toBe('https://cdn.rc.test/a.mp4');
        expect(recurbateStreamUrl('<source src="https://cdn.rc.test/m.m3u8" type="application/x-mpegURL">')).toBe(
            'https://cdn.rc.test/m.m3u8',
        );
    });

    test('SexuCom: playerSettings clip.downloadUrl, then best-quality source', () => {
        expect(
            sexuDirectUrl(
                '<script>var playerSettings = {"clip":{"downloadUrl":"https://cdn.sx.test/d.mp4"}};</script>',
            ),
        ).toBe('https://cdn.sx.test/d.mp4');
        const sources =
            '<script>var playerSettings = {"clip":{"sources":[{"quality":"240p","src":"https://cdn.sx.test/240.mp4"},' +
            '{"quality":"720p","src":"https://cdn.sx.test/720.mp4"}]}};</script>';
        expect(sexuDirectUrl(sources)).toBe('https://cdn.sx.test/720.mp4');
        expect(sexuDirectUrl('<div>no player</div>')).toBeUndefined();
    });

    test('Sextube6Com: double-base64 HLS listing; tallest variant wins', () => {
        const b2 =
            'UEhOdmRYSmpaU0IwYVhSc1pUMGlNell3Y0NJZ2MzSmpQU0pvZEhSd2N6b3ZMMmd1YzNndWRHVnpkQzh6TmpBdWJUTjFPQ0krUEhOdmRYSmpaU0IwYVhSc1pUMGlOekl3Y0NJZ2MzSmpQU0pvZEhSd2N6b3ZMMmd1YzNndWRHVnpkQzgzTWpBdWJUTjFPQ0kr';
        expect(sextubeBestHls(`<script>var x = atob("${b2}");</script>`)).toBe('https://h.sx.test/720.m3u8');
    });

    test('StileProjectCom: highest KVS quality, legacy source, title from slug', () => {
        const page = 'https://www.stileproject.test/video/clip-1.html';
        const kvs =
            "video_url : 'https://cdn.st.test/480.mp4', video_url_text : '480p', " +
            "video_alt_url : 'https://cdn.st.test/720.mp4', video_alt_url_text : '720p',";
        expect(stileKvsUrl(kvs, page)).toBe('https://cdn.st.test/720.mp4');
        expect(stileLegacyUrl('<source src="https://cdn.st.test/legacy.mp4" type=\'video/mp4\'>', page)).toBe(
            'https://cdn.st.test/legacy.mp4',
        );
        expect(stileTitle(page)).toBe('clip');
        expect(stileTitle('https://www.stileproject.test/videos/42/some-clip/')).toBe('some clip');
    });

    test('StreamclClick: slug from /play/<slug>.html', () => {
        expect(streamclSlug('https://streamcl.click/play/AbC123.html')).toBe('AbC123');
        expect(streamclSlug('https://streamcl.click/embed/AbC123')).toBeUndefined();
    });

    test('SxyprnCom: digit sums, URL-safe token, path rewrite, counter and title cleanup', () => {
        expect(sxyprnDigitSum('a1b22')).toBe(5);
        expect(sxyprnToken(3, 4)).toBe('My1zeHlwcm4uY29tLTQ.');
        expect(sxyprnPath('x/v/s1/s2/s3/50/a12/b34/file', 8)).toBe(
            '/x/v8/My1zeHlwcm4uY29tLTc./s1/s2/s3/40/a12/b34/file',
        );
        expect(sxyprnCounter('tmp[1] += "12" + "/";')).toBe(12);
        expect(sxyprnCounter('nothing here')).toBe(8);
        expect(sxyprnTitle("<meta property='og:title' content='My Clip on SexyPorn'/>")).toBe('My Clip');
        expect(sxyprnTitle("<meta property='og:title' content='Clip WATCH FULL VIDEO here'/>")).toBe('Clip');
    });

    test('PorntrexComCrawler: album images, playlist items, AJAX paging', () => {
        expect(
            porntrexAlbumUrls('<a href="https://www.porntrex.test/albums/1/x/img1/" class="item" rel="images">'),
        ).toEqual(['https://www.porntrex.test/albums/1/x/img1/']);
        expect(
            porntrexPlaylistUrls('<a data-playlist-item="https://www.porntrex.test/video/12/clip-one">x</a>'),
        ).toEqual(['https://www.porntrex.test/video/12/clip-one']);
        expect(porntrexHasNextPage('<a href="?from1:02">next</a>', 2)).toBe(true);
        expect(porntrexHasNextPage('<a href="?from1:02">next</a>', 3)).toBe(false);
        const url = porntrexPlaylistPageUrl('https://x.test/playlists/1/a/', 2);
        expect(url.startsWith('https://x.test/playlists/1/a/?mode=async&function=get_block')).toBe(true);
        expect(url.endsWith('&from1=2')).toBe(true);
    });
});

describe('JD parity h2 batch 6: static ports and spec overrides', () => {
    test('TeenpornocityCom: stream path uses the id from the URL', () => {
        const page = 'https://teenpornocity.com/video/abc123/clip/';
        expect(teenpornocityFid(page)).toBe('abc123');
        expect(teenpornocityStreamUrl('<a href="/video/abc123/stream">', page, 'abc123')).toBe(
            'https://teenpornocity.com/video/abc123/stream',
        );
        expect(teenpornocityStreamUrl('<a href="/video/zzz999/stream">', page, 'abc123')).toBeUndefined();
    });

    test('ThisAVCom: DASH manifest is replaced by its BaseURL file; packed source regex', () => {
        expect(thisavBaseUrlFile('https://cdn.test/dash/v.mpd', '<MPD><BaseURL>video_hd.mp4</BaseURL></MPD>')).toBe(
            'https://cdn.test/dash/video_hd.mp4',
        );
        expect(thisavBaseUrlFile('https://cdn.test/dash/v.mpd', '<MPD></MPD>')).toBeUndefined();
        const spec = getPluginSpec('hoster', 'ThisAVCom');
        const page = 'https://www.thisav.test/video/1/';
        const html =
            '<source src="https://cdn.test/sd.mp4" label="SD"><source src="https://cdn.test/hd.mp4" label="HD">';
        expect(runSpecRegexes(html, spec.regexes, page)[0]).toBe('https://cdn.test/hd.mp4');
        expect(runSpecRegexes("var s=1;source='https://cdn.test/packed.mpd';", spec.regexes, page)).toEqual([
            'https://cdn.test/packed.mpd',
        ]);
    });

    test('TrendypornCom: highest non-HLS label from the sources list, spec regex as fallback', () => {
        const spec = getPluginSpec('hoster', 'TrendypornCom');
        const page = 'https://www.trendyporn.test/video/a-1.html';
        const sources =
            "<script>var p = {sources: [{src:'https://cdn.test/360.mp4', label:'360p'}, " +
            "{src:'https://cdn.test/1080.mp4', label:'1080p'}, {src:'https://cdn.test/hls.m3u8', label:'2160p'}]};</script>";
        expect(pickTrendypornSource(sources, page, spec.regexes)).toBe('https://cdn.test/1080.mp4');
        const plain = '<source src="https://cdn.test/plain.mp4" type="video/mp4">';
        expect(pickTrendypornSource(plain, page, spec.regexes)).toBe('https://cdn.test/plain.mp4');
    });

    test('Tube8Com: best mediaDefinition height, first entry as fallback', () => {
        expect(
            pickTube8Quality([
                { height: 240, videoUrl: '/a' },
                { height: 1080, videoUrl: '/b' },
                { quality: '720', videoUrl: '/c' },
            ])?.videoUrl,
        ).toBe('/b');
        expect(
            pickTube8Quality([
                { quality: '480', videoUrl: '/x' },
                { quality: '1080', videoUrl: '/y' },
            ])?.videoUrl,
        ).toBe('/y');
        expect(tube8MediaDefinition('"mediaDefinition": [{"height":720,"videoUrl":"/v/720"}]')).toEqual([
            { height: 720, videoUrl: '/v/720' },
        ]);
    });

    test('UflashTv: base64 var must contain the id; otherwise the ajax video_src', () => {
        const b64 = Buffer.from('https://cdn.test/uflash/123/clip.mp4').toString('base64');
        const html = `<script>var vid = "${b64}";</script>`;
        expect(uflashBase64Source(html, '123')).toBe('https://cdn.test/uflash/123/clip.mp4');
        expect(uflashBase64Source(html, '999')).toBeUndefined();
        expect(uflashApiSource('{"video_src":"https:\\/\\/cdn.test\\/uflash\\/a.mp4"}')).toBe(
            'https://cdn.test/uflash/a.mp4',
        );
        expect(uflashApiSource('{"error":1}')).toBeUndefined();
    });

    test('UnknownPornScript4: playerConfig flvMask when flashvars name one, else <source>', () => {
        const html = '<script>var flashvars = "file=https://www.luxuretv.test/playerConfig.php?vid=42&x=1";</script>';
        const cfg = usPs4PlayerConfigUrl(html);
        expect(cfg).toBe('https://www.luxuretv.test/playerConfig.php?vid=42');
        expect(usPs4FlvMask('var c = "flvMask:https://cdn.test/v.mp4;other";', cfg ?? '')).toBe(
            'https://cdn.test/v.mp4',
        );
        expect(usPs4PlayerConfigUrl('<p>no config</p>')).toBeUndefined();
        expect(
            usPs4SourceUrl('<video><source src="/media/x.mp4"></video>', 'https://luxuretv.test/videos/a-1.html'),
        ).toBe('https://luxuretv.test/media/x.mp4');
    });

    test('UnknownPornScript5: JW Player file first, else best-quality sources entry', () => {
        const page = 'https://boyfriendtv.test/videos/1/clip/';
        const jw = '<script>jwplayer(\'p\').setup({ file: "https://cdn.test/first.mp4" });</script>';
        expect(pickUnknownPornScript5Sources(jw, page)).toEqual(['https://cdn.test/first.mp4']);
        const list =
            "<script>jwplayer('p').setup({ sources: [{src:'https://cdn.test/360.mp4',label:'360p'}," +
            "{src:'https://cdn.test/1080.mp4',label:'1080p'}] });</script>";
        expect(pickJwPlayerSource(list)).toBe('https://cdn.test/1080.mp4');
        expect(pickUnknownPornScript5Sources(list, page)).toEqual(['https://cdn.test/1080.mp4']);
    });

    test('UpskirtTv: highest labelled quality from the HLS list', () => {
        const json = JSON.stringify({
            mp4: [
                { src: 'https://cdn.test/a/360p.mp4', title: '360p.mp4' },
                { src: 'https://cdn.test/a/1080p.mp4', title: '1080p.mp4' },
                { src: 'https://cdn.test/a/hd.mp4', title: 'HD' },
            ],
        });
        expect(pickUpskirtSource(json)).toBe('https://cdn.test/a/1080p.mp4');
        expect(pickUpskirtSource(JSON.stringify({ mp4: [{ src: 'https://cdn.test/a/x.mp4' }] }))).toBe(
            'https://cdn.test/a/x.mp4',
        );
        expect(pickUpskirtSource('{}')).toBeUndefined();
    });

    test('SxyprnComCrawler: listing post links and ?page= links; post pages are detected', () => {
        const listing =
            "<div class='post_el_small'><div class='post_vid_thumb'><a href='/post/0123456789abc' " +
            "title='Clip One'><span>hd</span></div></a></div><a href='/tag-x.html?page=2'>next</a>";
        expect(extractSxyprnListing(listing, 'https://sxyprn.test/tag-x.html')).toEqual([
            'https://sxyprn.test/post/0123456789abc',
            'https://sxyprn.test/tag-x.html?page=2',
        ]);
        const blog =
            "<div class='post_el_small'><div class='post_vid_thumb'><a href='/post/fedcba9876543' " +
            "data-title='Blog Clip' class='t'>x</a></div></div>";
        expect(extractSxyprnListing(blog, 'https://sxyprn.test/blog/0123456789abc/1.html')).toEqual([
            'https://sxyprn.test/post/fedcba9876543',
        ]);
        expect(isSxyprnPostUrl('https://sxyprn.com/post/0123456789abc.html')).toBe(true);
        expect(isSxyprnPostUrl('https://sxyprn.com/tag-x.html')).toBe(false);
    });

    test('TokyomotionNet: HD source first, otherwise the last <source>', () => {
        const spec = getPluginSpec('hoster', 'TokyomotionNet');
        const page = 'https://www.tokyomotion.test/video/1';
        const sd =
            '<source src="https://cdn.test/a/sd1.mp4" type="video/mp4"><source src="https://cdn.test/a/sd2.mp4" type="video/mp4">';
        expect(runSpecRegexes(sd, spec.regexes, page)[0]).toBe('https://cdn.test/a/sd2.mp4');
        const hd =
            '<source src="https://cdn.test/a/sd1.mp4" type="video/mp4"><source src="https://cdn.test/hd/hd.mp4" type="video/mp4">' +
            '<source src="https://cdn.test/a/sd2.mp4" type="video/mp4">';
        expect(runSpecRegexes(hd, spec.regexes, page)[0]).toBe('https://cdn.test/hd/hd.mp4');
    });

    test('TrannytubeTv: JS file/video keys, file/url keys, <source> and CDN fallbacks', () => {
        const spec = getPluginSpec('hoster', 'TrannytubeTv');
        const page = 'https://www.trannytube.test/movies/1/x';
        expect(runSpecRegexes("'video' : 'https://cdn.test/v.mp4'", spec.regexes, page)[0]).toBe(
            'https://cdn.test/v.mp4',
        );
        expect(runSpecRegexes('<source src="https://cdn.test/s.mp4" type="video/mp4">', spec.regexes, page)[0]).toBe(
            'https://cdn.test/s.mp4',
        );
        expect(runSpecRegexes('"https://x1.trannytube.tv/video12/f/abc.mp4"', spec.regexes, page)[0]).toBe(
            'https://x1.trannytube.tv/video12/f/abc.mp4',
        );
    });

    test('UnknownPornScript1: clip url, file/url keys, <source>; offline markers', () => {
        const spec = getPluginSpec('hoster', 'UnknownPornScript1');
        const page = 'https://xtwisted.test/video/1';
        expect(
            runSpecRegexes(
                "jwplayer({ clip: { url: 'https://cdn.test/clip.mp4', autoPlay: true }, });",
                spec.regexes,
                page,
            )[0],
        ).toBe('https://cdn.test/clip.mp4');
        expect(runSpecRegexes('<video><source src="https://cdn.test/src.mp4"></video>', spec.regexes, page)[0]).toBe(
            'https://cdn.test/src.mp4',
        );
        expect(matchesOfflineSpec("<p>We're sorry, the content titled X</p>", spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec('<div class="player" id="x"> Deleted </div>', spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec('<source src="https://cdn.test/src.mp4">', spec.offlineRegexes)).toBe(false);
    });

    test('VidearnCom: final-url, file: group 1 and <source>; offline only without og:title', () => {
        const spec = getPluginSpec('hoster', 'VidearnCom');
        const page = 'https://pornxs.test/video/1';
        expect(runSpecRegexes('config-final-url="https://cdn.test/final.mp4"', spec.regexes, page)[0]).toBe(
            'https://cdn.test/final.mp4',
        );
        expect(runSpecRegexes('file: "https://cdn.test/f.mp4"', spec.regexes, page)[0]).toBe('https://cdn.test/f.mp4');
        expect(runSpecRegexes('<source src="/media/s.mp4">', spec.regexes, page)[0]).toBe(
            'https://pornxs.test/media/s.mp4',
        );
        expect(
            matchesOfflineSpec(
                '<meta property="og:title" content="Clip"><div class="video__movie">',
                spec.offlineRegexes,
            ),
        ).toBe(false);
        expect(matchesOfflineSpec('<div class="video__movie"></div>', spec.offlineRegexes)).toBe(true);
    });
});

describe('JD batch 7 parity (static, no network)', () => {
    const page = 'https://site.test/video/1';

    test('VivudCom: urls_CDN best non-HLS quality, then file/video, <source>, og:video', () => {
        const spec = getPluginSpec('hoster', 'VivudCom');
        const cdn =
            '"urls_CDN" : {"240": "https://cdn.test/240.mp4", "720": "https://cdn.test/720.m3u8", "480": "https://cdn.test/480.mp4"}';
        expect(runSpecRegexes(cdn, spec.regexes, page)[0]).toBe('https://cdn.test/480.mp4');
        expect(runSpecRegexes("'file' : 'https://cdn.test/f.mp4'", spec.regexes, page)[0]).toBe(
            'https://cdn.test/f.mp4',
        );
        expect(runSpecRegexes('<source src="https://cdn.test/s.mp4" type="video/mp4">', spec.regexes, page)[0]).toBe(
            'https://cdn.test/s.mp4',
        );
        expect(
            runSpecRegexes('<meta property="og:video" content="https://cdn.test/og.mp4">', spec.regexes, page)[0],
        ).toBe('https://cdn.test/og.mp4');
    });

    test('WickedsickTv: <source> with video/mp4 or flv type', () => {
        const spec = getPluginSpec('hoster', 'WickedsickTv');
        expect(runSpecRegexes('<source src="https://cdn.test/w.mp4" type="video/mp4">', spec.regexes, page)[0]).toBe(
            'https://cdn.test/w.mp4',
        );
        expect(runSpecRegexes("<source src='https://cdn.test/w.flv' type='flv'>", spec.regexes, page)[0]).toBe(
            'https://cdn.test/w.flv',
        );
    });

    test('XChinaCo: hlsUrl var and src: HLS fallback', () => {
        const spec = getPluginSpec('hoster', 'XChinaCo');
        expect(runSpecRegexes('var hlsUrl = "https://cdn.test/v/index.m3u8";', spec.regexes, page)[0]).toBe(
            'https://cdn.test/v/index.m3u8',
        );
        expect(runSpecRegexes("player({ src: 'https://cdn.test/x/index.m3u8' })", spec.regexes, page)[0]).toBe(
            'https://cdn.test/x/index.m3u8',
        );
    });

    test('XChinaCoCrawler: photo images with _600x0 thumbnails rewritten, video HLS via hoster regexes', () => {
        const photos =
            '<img src="https://img.xchina.test/p/a_600x0.jpg"><img src="https://img.xchina.test/p/a_600x0.jpg"><img src="https://img.xchina.test/p/b.jpg">';
        expect(xchinaPhotoUrls(photos)).toEqual(['https://img.xchina.test/p/a.jpg', 'https://img.xchina.test/p/b.jpg']);
        expect(xchinaHlsUrl('var hlsUrl = "https://cdn.test/v.m3u8";', page)).toBe('https://cdn.test/v.m3u8');
        expect(xchinaHlsUrl('<html>no player</html>', page)).toBeNull();
    });

    test('XiaoshenkeNet: reversed id and quality bitmask pick the height', () => {
        const html = (quality: number) => `var id = "abc123"; var quality = parseInt("${quality}");`;
        expect(xiaoshenkeVideoUrl(html(6))).toBe('https://xiaoshenke.net/vid/321cba/720');
        expect(xiaoshenkeVideoUrl(html(9))).toBe('https://xiaoshenke.net/vid/321cba/1080');
        expect(xiaoshenkeVideoUrl(html(1))).toBe('https://xiaoshenke.net/vid/321cba/360');
        expect(xiaoshenkeVideoUrl('<html>nothing</html>')).toBeNull();
        expect(
            matchesOfflineSpec(
                '<div>Oops! This video has been deleted</div>',
                getPluginSpec('hoster', 'XiaoshenkeNet').offlineRegexes,
            ),
        ).toBe(true);
    });

    test('XiaoshenkeNetCrawler: videoh / videotr / videox redirect targets', () => {
        expect(xiaoshenkeRedirect('https://xiaoshenke.net/videoh/abcdef')).toBe('https://mydaddy.cc/video/abcdef/');
        expect(xiaoshenkeRedirect('https://xiaoshenke.net/videovideotr/abcdef')).toBe(
            'https://www.porntrex.com/embed/abcdef',
        );
        expect(xiaoshenkeRedirect('https://xiaoshenke.net/videox/abcdef')).toBe('https://sxyprn.com/post/abcdef.html');
        expect(xiaoshenkeRedirect('https://xiaoshenke.net/other/abcdef')).toBeNull();
    });

    test('VPornoTv: playerConfig <mp4>, vmedia flv fallback, offline marker', () => {
        expect(extractVPornoTvUrl('<playerConfig><mp4>https://cdn.test/a.mp4?x=1&amp;y=2</mp4></playerConfig>')).toBe(
            'https://cdn.test/a.mp4?x=1&y=2',
        );
        expect(extractVPornoTvUrl('<file>http://v3.vmedia.tv/videos/ab12/cd34/vporno/123.flv</file>')).toBe(
            'http://v3.vmedia.tv/videos/ab12/cd34/vporno/123.flv',
        );
        expect(extractVPornoTvUrl('<config></config>')).toBeNull();
        expect(vpornoTvOffline('<file>no authorised!</file>')).toBe(true);
        expect(vpornoTvOffline('<mp4>https://cdn.test/a.mp4</mp4>')).toBe(false);
    });

    test('XtremestreamCo: XSFTK player token and HLS variant pick (2160, else best bandwidth)', () => {
        expect(xtremestreamPlayerToken('XSFTK.boot("abc", "TOKEN123", 1)')).toBe('TOKEN123');
        expect(xtremestreamPlayerToken('<html></html>')).toBeNull();
        const base = 'https://xtremestream.test/player/proto_api.php?op=castmaster';
        const withTop = [
            '#EXTM3U',
            '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
            '360/index.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160',
            '2160/index.m3u8',
        ].join('\n');
        expect(pickXtremestreamVariant(withTop, base)).toBe('https://xtremestream.test/player/2160/index.m3u8');
        const noTop = [
            '#EXTM3U',
            '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
            '360/index.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080',
            '1080/index.m3u8',
        ].join('\n');
        expect(pickXtremestreamVariant(noTop, base)).toBe('https://xtremestream.test/player/1080/index.m3u8');
    });

    test('XXXAPornCom: flashvars file=, <source type=video/ and embed <src>', () => {
        const spec = getPluginSpec('hoster', 'XXXAPornCom');
        expect(runSpecRegexes("jwplayer('flashvars','file=http://cdn.test/f.mp4')", spec.regexes, page)[0]).toBe(
            'http://cdn.test/f.mp4',
        );
        expect(runSpecRegexes('<source src="http://cdn.test/s.mp4" type=\'video/mp4\'>', spec.regexes, page)[0]).toBe(
            'http://cdn.test/s.mp4',
        );
        expect(extractXxxAPornEmbedSrc('<config><src>http://cdn.test/e.mp4</src></config>')).toBe(
            'http://cdn.test/e.mp4',
        );
    });

    test('XxxBunkerCom: player <source type=video/mp4>, canonical page and /player id', () => {
        expect(xxxBunkerPlayerSource('<source src="https://cdn.test/x.mp4" type="video/mp4">')).toBe(
            'https://cdn.test/x.mp4',
        );
        expect(xxxBunkerCanonicalUrl('<link rel="canonical" href="https://xxxbunker.com/some-slug">')).toBe(
            'https://xxxbunker.com/some-slug',
        );
        expect(xxxBunkerInternalId('<a href="https://xxxbunker.com/embed/1234">', 'xxxbunker.com')).toBe('1234');
    });

    test('XyouCom: members host is rewritten to the public host; player regexes', () => {
        expect(xyouPublicUrl('http://members.xyou.com/en/s2/episode/123')).toBe('http://xyou.com/en/s2/episode/123');
        const spec = getPluginSpec('hoster', 'XyouCom');
        expect(runSpecRegexes("'video': 'https://cdn.test/y.mp4'", spec.regexes, page)[0]).toBe(
            'https://cdn.test/y.mp4',
        );
        expect(
            runSpecRegexes('<meta property="og:video" content="https://cdn.test/o.mp4">', spec.regexes, page)[0],
        ).toBe('https://cdn.test/o.mp4');
    });

    test('YouramateurpornCom: embed read via dummy video page; <source type=video/mp4> regex', () => {
        expect(youramateurpornDummyUrl('https://www.youramateurporn.com/embed/55')).toBe(
            'https://www.youramateurporn.com/video/dummy-55.html',
        );
        const spec = getPluginSpec('hoster', 'YouramateurpornCom');
        expect(runSpecRegexes('<source src="https://cdn.test/y.mp4" type=\'video/mp4\'>', spec.regexes, page)[0]).toBe(
            'https://cdn.test/y.mp4',
        );
    });

    test('YourporntubeCom: <source video/mp4> regex and embed fallback original /video/ path', () => {
        expect(yourporntubeDirectUrl('<source src="https://cdn.test/v.mp4?md5=a&expires=1" type="video/mp4">')).toBe(
            'https://cdn.test/v.mp4?md5=a&expires=1',
        );
        expect(yourporntubeOriginalPath('<a href="/video/123/some-title/">')).toBe('/video/123/some-title/');
        const spec = getPluginSpec('hoster', 'YourporntubeCom');
        expect(runSpecRegexes('<source src="https://cdn.test/n.mp4" type="video/mp4">', spec.regexes, page)).toEqual([
            'https://cdn.test/n.mp4',
        ]);
    });

    test('VivudCom and XyouCom: (file|url) key regex and <source video/mp4> regex', () => {
        const vivud = getPluginSpec('hoster', 'VivudCom');
        expect(runSpecRegexes('url: "https://cdn.test/u.mp4"', vivud.regexes, page)[0]).toBe('https://cdn.test/u.mp4');
        const xyou = getPluginSpec('hoster', 'XyouCom');
        expect(runSpecRegexes('url: "https://cdn.test/xu.mp4"', xyou.regexes, page)[0]).toBe('https://cdn.test/xu.mp4');
        expect(runSpecRegexes('<source src="https://cdn.test/xs.mp4" type="video/mp4">', xyou.regexes, page)[0]).toBe(
            'https://cdn.test/xs.mp4',
        );
    });
});
