import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { extractSpecJsonUrls, getPluginSpec, matchesOfflineSpec, runSpecRegexes } from '../lib/spec_loader.ts';
import { extractChomikFolderFiles } from '../plugins/decrypters/ChoMikujPlFolder.ts';
import { parseCivitaiImagesPayload, parseCivitaiModelPayload } from '../plugins/decrypters/CivitaiComCrawler.ts';
import { parseCumStContent } from '../plugins/decrypters/CumStCrawler.ts';
import { extractDeluxemusicConfigUrls } from '../plugins/decrypters/DeluxemusicTvPlaylist.ts';
import { extractEroScriptsVideoItems } from '../plugins/decrypters/EroScriptsComCrawler.ts';
import { extractFourSharedDirId, parseFourSharedChangeDir } from '../plugins/decrypters/FourSharedComFolder.ts';
import { buildHanimeVideoUrl } from '../plugins/decrypters/HanimeTvCrawler.ts';
import { buildJavhdSceneUrl } from '../plugins/decrypters/JavhdComCrawler.ts';
import { buildMissavCanonicalUrl } from '../plugins/decrypters/MissavComCrawler.ts';
import { buildOtakuDownloadUrl, parseOtakuDownloadUrls } from '../plugins/decrypters/OtakuAttitudeNetCrawler.ts';
import { parsePeerTubeVideos } from '../plugins/decrypters/PeerTubeCrawler.ts';
import { findRecordbateNextPage, parseRecordbateProfilePage } from '../plugins/decrypters/RecordbateComProfile.ts';
import {
    findRecurbateNextPage,
    parseRecurbateProfilePage,
    rewriteRecurbateHost,
} from '../plugins/decrypters/RecurbateComProfile.ts';
import {
    extractRedditFallbackLinks,
    parseRedditMediaEmbed,
} from '../plugins/decrypters/RedditComCrawlerRedditMedia.ts';
import { parseSaintFolderHtml } from '../plugins/decrypters/SaintToFolder.ts';
import { buildSexComShortsUrl } from '../plugins/decrypters/SexComShortsCrawler.ts';
import { canonicalShooshtimeUrl, isSelfHostedShooshtimeUrl } from '../plugins/decrypters/ShooshtimeComCrawler.ts';
import {
    extractVscoPreloadedState,
    parseVscoApiPage,
    parseVscoProfileState,
    parseVscoSingleMedia,
} from '../plugins/decrypters/VscoCoCrawler.ts';
import { buildChoMikujStreamUrl, parseChoMikujFid } from '../plugins/hosters/ChoMikujPl.ts';
import { extractDlFreeFileParam } from '../plugins/hosters/DlFreeFr.ts';
import {
    buildHulkShareApiUrl,
    extractHulkShareDirectUrl,
    extractHulkShareFid,
} from '../plugins/hosters/HulkShareCom.ts';
import { buildPikpakCaptchaSign, parsePikpakFileUrl, pickPikpakMediaLink } from '../plugins/hosters/MyPikpakCom.ts';
import {
    buildPandoraContentUrl,
    buildPandoraKeyQuery,
    makePandoraCookie,
    parsePandoraVodInfo,
} from '../plugins/hosters/PandoraTV.ts';
import { extractSankakuWebsiteUrl, parseSankakuApiPost } from '../plugins/hosters/SankakucomplexCom.ts';
import { extractStashMediaUrl } from '../plugins/hosters/StaSh.ts';
import { decodeTurbovidScript, parseTurbovidForm } from '../plugins/hosters/Turbovid.ts';
import {
    buildYandexAlbumItemId,
    buildYandexAlbumResourceId,
    extractYandexJsonString,
    normalizeYandexAlbumFileUrl,
} from '../plugins/hosters/YandexAlbum.ts';

describe('Parity C spec overrides', () => {
    test('AnimeUltimeNetCrawler picks root-relative info pages', () => {
        const spec = getPluginSpec('decrypter', 'AnimeUltimeNetCrawler');
        const html = `<a href="/info-0-1/456/one-piece-vf">ep1</a><a href="/info-0-1/456/one-piece-vf">dupe</a>`;
        expect(runSpecRegexes(html, spec.regexes, 'https://www.anime-ultime.net/file-0-1/123/serie')).toEqual([
            'https://www.anime-ultime.net/info-0-1/456/one-piece-vf',
        ]);
    });

    test('AvxHmeWCrawler keeps /go/ redirect links and internal release links', () => {
        const spec = getPluginSpec('decrypter', 'AvxHmeWCrawler');
        const html = [
            `<a href="https://avxhome.st/go/0123456789abcdef0123456789abcdef/1/">DL1</a>`,
            `<a href="https://avxhome.st/video/some-release/">release</a>`,
            `<a href="/go/another-host/">DL2</a>`,
            `<a href="/go/42/download/name.mkv">DL3</a>`,
            `<a href="https://avxhome.st/tag/junk/">tag</a>`,
        ].join('\n');
        const urls = runSpecRegexes(html, spec.regexes, 'https://avxhome.st/m/123/');
        expect(urls).toContain('https://avxhome.st/go/0123456789abcdef0123456789abcdef/1/');
        expect(urls).toContain('https://avxhome.st/go/another-host/');
        expect(urls).toContain('https://avxhome.st/go/42/');
        expect(urls).toContain('https://avxhome.st/video/some-release/');
        expect(urls).not.toContain('https://avxhome.st/tag/junk/');
        expect(spec.usesHttpLinks).toBe(false);
        expect(spec.jsonKeys).toEqual([]);
    });

    test('CamvaultXyzCrawler extracts the page <source> media url', () => {
        const spec = getPluginSpec('decrypter', 'CamvaultXyzCrawler');
        const html = `<video controls><source src="https://camvault.xyz/v2/?aaf00" type="video/mp4"></video>`;
        expect(runSpecRegexes(html, spec.regexes, 'https://camvault.xyz/download/clip-123.html')).toEqual([
            'https://camvault.xyz/v2/?aaf00',
        ]);
        expect(matchesOfflineSpec('> The video you have tried to access does not exist', spec.offlineRegexes)).toBe(
            true,
        );
    });

    test('ClipHunterCom reads gexoFiles url keys and no longer grabs the raw JSON blob', () => {
        const spec = getPluginSpec('hoster', 'ClipHunterCom');
        const html = `<script>var gexoFiles = {"clip_720p.mp4":{"url":"https://cdn.cliphunter.com/v/720.mp4","fmt":"mp4"}}; </script>`;
        expect(runSpecRegexes(html, spec.regexes, 'https://www.cliphunter.com/123')).toEqual([]);
        expect(extractSpecJsonUrls(html, spec.jsonKeys, 'https://www.cliphunter.com/123')).toEqual([
            'https://cdn.cliphunter.com/v/720.mp4',
        ]);
    });

    test('DoodstreamComFolder keeps self-hosted /e/ and /d/ video links', () => {
        const spec = getPluginSpec('decrypter', 'DoodstreamComFolder');
        const html = [
            `<a href="https://dood.to/e/abc12345678">video</a>`,
            `<a href="https://dood.to/f/folder123">folder</a>`,
            `<a href="https://other.site/x">ext</a>`,
        ].join('\n');
        expect(runSpecRegexes(html, spec.regexes, 'https://dood.to/f/folder123')).toEqual([
            'https://dood.to/e/abc12345678',
        ]);
    });

    test('EromeComCrawler extracts album image and video media', () => {
        const spec = getPluginSpec('decrypter', 'EromeComCrawler');
        const html = [
            `<div class="media-group" id="1"><div class="media-element">`,
            `<a class="img" data-src="https://v.erome.com/1/image.jpg" href="https://www.erome.com/i/1">`,
            `<img src="https://v.erome.com/1/thumb.jpg"></a></div></div>`,
            `<div class="media-group" id="2"><div class="media-element video">`,
            `<video poster="https://v.erome.com/2/p.jpg">`,
            `<source src="https://v.erome.com/2/clip.mp4" type='video/mp4'></video></div></div>`,
        ].join('');
        const urls = runSpecRegexes(html, spec.regexes, 'https://www.erome.com/a/AbC123');
        // Image candidates are dropped by the shared engine on purpose; assert the JD image regex itself matches.
        const imageRegex = spec.regexes?.[0] ?? '';
        expect(new RegExp(imageRegex).exec(html)?.[1]).toBe('https://v.erome.com/1/image.jpg');
        expect(urls).toEqual(['https://v.erome.com/2/clip.mp4']);
    });

    test('ChThnhInfo keeps only url captures and treats the TYPE2 marker as online', () => {
        const spec = getPluginSpec('hoster', 'ChThnhInfo');
        const type1 = `<p><a href="/animeDownload/download/1/foo/bar.mp4">dl</a>`;
        expect(runSpecRegexes(type1, spec.regexes, 'https://chauthanh.info/animeDownload/download/1/foo/bar')).toEqual([
            'https://chauthanh.info/animeDownload/download/1/foo/bar.mp4',
        ]);
        const type2 = [
            `<h3>Download file x</h3>`,
            `File name: <b>ep1.mp4</b>`,
            `<a href="/animeOST/download/abc/ep1.mp4">dl</a>`,
            `[Download to your computer]`,
        ].join('');
        expect(runSpecRegexes(type2, spec.regexes, 'https://chauthanh.info/animeOST/download/abc/ep1.mp4')).toEqual([
            'https://chauthanh.info/animeOST/download/abc/ep1.mp4',
        ]);
        expect(matchesOfflineSpec(type2, spec.offlineRegexes)).toBe(false);
    });

    test('FourSyncCom keeps only the 4sync download link, not page filenames', () => {
        const spec = getPluginSpec('hoster', 'FourSyncCom');
        const html = [
            `<span id="fileNameTextSpan">clip.mp4</span>`,
            `<div class="fileInfoBlock"> <span>100 MB<`,
            `alt="clip.mp4"/><br><br> Click here to download this file`,
            `<a href="#" onclick='window.location="https://s1.4sync.com/download/abc123/clip.mp4"'>Download</a>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://www.4sync.com/file/AbC123')).toEqual([
            'https://s1.4sync.com/download/abc123/clip.mp4',
        ]);
        expect(spec.regexes).toHaveLength(1);
    });

    test('FrancetelevisionsFrCrawler reads only iframe embeds, no JSON keys', () => {
        const spec = getPluginSpec('decrypter', 'FrancetelevisionsFrCrawler');
        const html = [
            `<iframe allowfullscreen data-src="https://www.dailymotion.com/embed/video/x8abc">`,
            `<script>window.__DATA__ = {"url":"https://www.france.tv/not-a-video.html","video":"x"};</script>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://www.france.tv/show/video.html')).toEqual([
            'https://www.dailymotion.com/embed/video/x8abc',
        ]);
        expect(spec.jsonKeys).toEqual([]);
        expect(extractSpecJsonUrls(html, spec.jsonKeys, 'https://www.france.tv/show/video.html')).toEqual([]);
    });

    test('GermanTVChannelMediathek reads the JSON-LD contentUrl', () => {
        const spec = getPluginSpec('decrypter', 'GermanTVChannelMediathek');
        const html = [
            `<script type="application/ld+json">`,
            `{"@type":"VideoObject","name":"Sendung","contentUrl":"https://cdn.example.tv/mediathek/sendung.mp4"}`,
            `</script>`,
        ].join('');
        expect(
            extractSpecJsonUrls(html, spec.jsonKeys, 'https://www.muenchen.tv/mediathek/video/x-01-01-2026'),
        ).toEqual(['https://cdn.example.tv/mediathek/sendung.mp4']);
    });

    test('HentaiAnimestigmaComCrawler keeps the embed iframe/source only', () => {
        const spec = getPluginSpec('decrypter', 'HentaiAnimestigmaComCrawler');
        const html = [
            `<iframe src="https://hentai.animestigma.com/embed/42" frameborder="0" scrolling="no"></iframe>`,
            `<source src="https://cdn.example/video.mp4" type="video/mp4">`,
            `<a href="https://hentai.animestigma.com/other-title/">other</a>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://hentai.animestigma.com/some-title/')).toEqual([
            'https://hentai.animestigma.com/embed/42',
            'https://cdn.example/video.mp4',
        ]);
    });

    test('HentaiDudeComCrawler collects item pages but not pagination pages', () => {
        const spec = getPluginSpec('decrypter', 'HentaiDudeComCrawler');
        const html = [
            `<a href="https://hentaidude.com/some-title-episode-1/">ep1</a>`,
            `<a href="https://hentaidude.com/another-ova/">ova</a>`,
            `<a href="https://hentaidude.com/page/2/">2</a>`,
            `<a href="https://twitter.com/hentaidude">tw</a>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://hentaidude.com/page/1/')).toEqual([
            'https://hentaidude.com/some-title-episode-1/',
            'https://hentaidude.com/another-ova/',
        ]);
        expect(spec.usesHttpLinks).toBe(false);
    });

    test('HornOxeComCrawler captures the videos.hornoxe.com URL in group 1', () => {
        const spec = getPluginSpec('decrypter', 'HornOxeComCrawler');
        const html = [
            `<script>var player = {"file":"https://videos.hornoxe.com/clips/abc/clip.mp4"};</script>`,
            `<a href="https://www.hornoxe.com/some-post/2/">2</a>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://www.hornoxe.com/some-post/')).toEqual([
            'https://videos.hornoxe.com/clips/abc/clip.mp4',
        ]);
    });

    test('MegaDpUaFolder takes the hidden-link direct URL, not the row text', () => {
        const spec = getPluginSpec('decrypter', 'MegaDpUaFolder');
        const html = [
            `<tr><td><div class="urlfile"><a href="https://mega.dp.ua/AbC123">clip.mp4</a>`,
            `<span class="hidden-link" data-link="https://dl.mega.dp.ua/files/clip.mp4"></span></div></td></tr>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://mega.dp.ua/FolderXYZ')).toEqual([
            'https://dl.mega.dp.ua/files/clip.mp4',
        ]);
    });

    test('NaughtyamericaComCrawler returns the video source without gallery/zip junk', () => {
        const spec = getPluginSpec('decrypter', 'NaughtyamericaComCrawler');
        const html = [
            `<source src="https://content.naughtycdn.com/scene/clip_1080.mp4" type="video/mp4">`,
            `<a href="https://content.naughtycdn.com/photosets/x/large_1.jpg">pic</a>`,
            `<a class="download-zip" href="https://content.naughtycdn.com/photosets/x/photos.zip">zip</a>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://www.naughtyamerica.com/scene/some-scene-123')).toEqual([
            'https://content.naughtycdn.com/scene/clip_1080.mp4',
        ]);
    });
});

describe('Parity C ported plugins', () => {
    test('DlFreeFr hidden file field is read verbatim', () => {
        const html = `<form action="/getfile.pl" method="post"><input type="hidden" name="file" value="/getfile.pl?file=/uf/123/movie.mkv"></form>`;
        expect(extractDlFreeFileParam(html)).toBe('/getfile.pl?file=/uf/123/movie.mkv');
        expect(extractDlFreeFileParam('<html>nope</html>')).toBeNull();
    });

    test('ChoMikujPl builds the Video.ashx / Audio.ashx stream urls from the fid', () => {
        expect(parseChoMikujFid('https://chomikuj.pl/user/Folder/clip.mp4,123456789')).toBe('123456789');
        expect(parseChoMikujFid('https://chomikuj.pl/user/Folder/')).toBeNull();
        expect(buildChoMikujStreamUrl('https://chomikuj.pl', '123', true)).toBe(
            'https://chomikuj.pl/Audio.ashx?id=123&type=2&tp=mp3',
        );
        expect(buildChoMikujStreamUrl('https://chomikuj.pl', '123', false)).toMatch(
            /^https:\/\/chomikuj\.pl\/Video\.ashx\?id=123&type=1&ts=\d+&file=video&start=0$/,
        );
    });

    test('ChoMikujPlFolder parses the files-list response', () => {
        const html = [
            `<li class="fileItemContainer"><div class="fileinfo tab"><a rel="777" title="clip.mp4">`,
            `<li><a href="/user/Folder/clip.mp4,777">clip</a><span class="bold">clip</span>.mp4</a>`,
            `href="javascript:;"/></div></li>`,
        ].join('');
        expect(extractChomikFolderFiles(html, 'https://chomikuj.pl/user/Folder')).toEqual([
            {
                url: 'https://chomikuj.pl/user/Folder/clip.mp4,777',
                name: undefined,
                referer: 'https://chomikuj.pl/user/Folder',
            },
        ]);
    });

    test('Civitai model + images payloads yield direct media urls', () => {
        const model = {
            name: 'Some Model',
            modelVersions: [
                {
                    id: 7,
                    name: 'v1',
                    files: [
                        { name: 'model.safetensors', downloadUrl: 'https://civitai.com/api/download/models/111' },
                        { name: 'clip.mp4', downloadUrl: 'https://civitai.com/api/download/models/222' },
                    ],
                    images: [{ url: 'https://image.civitai.com/x/one.jpeg', type: 'image' }],
                },
                {
                    id: 8,
                    name: 'v2',
                    files: [{ name: 'other.mp4', downloadUrl: 'https://civitai.com/api/download/models/333' }],
                },
            ],
        };
        const modelItems = parseCivitaiModelPayload(model, 'https://civitai.com/models/999');
        expect(modelItems.map((i) => i.url)).toEqual([
            'https://civitai.com/api/download/models/111',
            'https://civitai.com/api/download/models/222',
            'https://image.civitai.com/x/one.jpeg',
            'https://civitai.com/api/download/models/333',
        ]);
        expect(parseCivitaiModelPayload(model, 'https://civitai.com/models/999', '8').map((i) => i.url)).toEqual([
            'https://civitai.com/api/download/models/333',
        ]);

        const images = {
            items: [{ url: 'https://image.civitai.com/x/video.mp4', type: 'video' }],
            metadata: { nextPage: null },
        };
        expect(parseCivitaiImagesPayload(images, 'https://civitai.com/posts/42').map((i) => i.url)).toEqual([
            'https://image.civitai.com/x/video.mp4',
        ]);
    });

    test('CumSt content payload builds cdn media urls, skipping locked items', () => {
        const payload = {
            id: 42,
            attachments: [
                {
                    storageKey: 'abc123',
                    originalFilename: 'clip.mp4',
                    variants: [{ name: 'preview.mp4' }, { name: 'original.mp4' }],
                },
                { locked: true, storageKey: 'secret', variants: [{ name: 'original.mp4' }] },
                { storageKey: 'novar' },
            ],
        };
        expect(parseCumStContent(payload, 'https://cum.st/creators/onlyfans/1/post/42')).toEqual([
            {
                url: 'https://cdn.cum.st/media/abc123/original.mp4',
                name: 'clip.mp4',
                referer: 'https://cum.st/creators/onlyfans/1/post/42',
            },
        ]);
    });

    test('EroScripts topic json yields only video hrefs', () => {
        const payload = {
            title: 'My Script',
            post_stream: {
                posts: [
                    {
                        id: 1,
                        post_number: 1,
                        cooked:
                            `<p><a href="https://discuss.eroscripts.com/uploads/short-url/clip.mp4">clip</a>` +
                            `<a href="/uploads/short-url/other.webm?dl=1">other</a>` +
                            `<a href="https://discuss.eroscripts.com/uploads/short-url/script.funscript">script</a></p>`,
                    },
                ],
            },
        };
        expect(
            extractEroScriptsVideoItems(payload, 'https://discuss.eroscripts.com/t/thread/12').map((i) => i.url),
        ).toEqual([
            'https://discuss.eroscripts.com/uploads/short-url/clip.mp4',
            'https://discuss.eroscripts.com/uploads/short-url/other.webm?dl=1',
        ]);
    });

    test('Deluxemusic builds 3Q SDN config urls from dataId and player3q ids', () => {
        const html = [
            `<script>var cfg = { dataId: "aabbccdd-1122-3344-5566-778899aabbcc" };</script>`,
            `<div id="player3q" data-id="ffffffff-1122-3344-5566-778899aabbcc"></div>`,
        ].join('');
        expect(extractDeluxemusicConfigUrls(html)).toEqual([
            'https://playout.3qsdn.com/config/aabbccdd-1122-3344-5566-778899aabbcc?key=0&timestamp=0',
            'https://playout.3qsdn.com/config/ffffffff-1122-3344-5566-778899aabbcc?key=0&timestamp=0',
        ]);
    });

    test('FourSharedComFolder reads the changeDir id and builds file/folder URLs', () => {
        expect(extractFourSharedDirId('https://www.4shared.com/folder/AbC123/My-folder.html')).toBe('AbC123');
        expect(extractFourSharedDirId('https://www.4shared.com/minifolder/XyZ789/name.html')).toBe('XyZ789');
        expect(extractFourSharedDirId('https://www.4shared.com/file/AbC123/name.html')).toBeNull();

        const payload = {
            curdirName: 'My folder',
            info: {
                files: [{ id: 'file1', name: 'clip.mp4', size: 10 }],
                dirs: [{ id: 'dir1', name: 'Season 1' }],
            },
        };
        expect(parseFourSharedChangeDir(payload)).toEqual([
            { url: 'https://www.4shared.com/file/file1/clip.mp4.html', name: 'clip.mp4' },
            { url: 'https://www.4shared.com/folder/dir1/Season%201.html', name: 'Season 1' },
        ]);
    });

    test('HanimeTvCrawler canonicalises the video page for the HanimeTv hoster', () => {
        expect(buildHanimeVideoUrl('https://hanime.tv/videos/hentai/some-title-1?utm=x')).toBe(
            'https://hanime.tv/videos/hentai/some-title-1',
        );
        expect(buildHanimeVideoUrl('https://hanime.tv/browse')).toBeNull();
    });

    test('JavhdComCrawler emits the canonical scene URL for the JavhdCom hoster', () => {
        expect(buildJavhdSceneUrl('https://www.javhd.com/en/id/12345/some-scene?ref=1')).toBe(
            'https://www.javhd.com/en/id/12345/some-scene',
        );
        expect(buildJavhdSceneUrl('https://example.com/en/id/12345/some-scene')).toBeNull();
    });

    test('MissavComCrawler builds the /en/<id> self-hosted URL without looping', () => {
        expect(buildMissavCanonicalUrl('https://missav.ws/dm12/en/ABC-123?ref=x')).toBe('https://missav.ws/en/ABC-123');
        expect(buildMissavCanonicalUrl('https://missavtv.com/en/ABC-123')).toBe('https://missavtv.com/en/ABC-123');
        expect(buildMissavCanonicalUrl('https://example.com/en/ABC-123')).toBeNull();
    });

    test('HulkShareCom builds the desktop-client API call and reads direct links', () => {
        expect(extractHulkShareFid('https://www.hulkshare.com/abc123def456')).toBe('abc123def456');
        expect(extractHulkShareFid('https://hu.lk/dl/abc123def456')).toBe('abc123def456');
        const api = buildHulkShareApiUrl('abc123def456');
        expect(api.startsWith('https://www.hulkshare.com/api.php?q=')).toBe(true);
        expect(decodeURIComponent(api.split('q=')[1])).toContain('"fileCode":["abc123def456"]');

        const html = `Download: <a href="https://s1.hulkshare.com/d/abc123def456/clip.mp3">here</a>`;
        expect(extractHulkShareDirectUrl(html, 'https://www.hulkshare.com/abc123def456')).toBe(
            'https://s1.hulkshare.com/d/abc123def456/clip.mp3',
        );
    });

    test('MyPikpakCom parses the share/file ids and prefers the original media link', () => {
        expect(parsePikpakFileUrl('https://mypikpak.com/s/Share_1?fileid=File_2')).toEqual({
            shareId: 'Share_1',
            fileId: 'File_2',
        });
        expect(parsePikpakFileUrl('https://mypikpak.com/s/Share_1')).toBeNull();
        expect(
            pickPikpakMediaLink({
                web_content_link: 'https://dl.example/web.mp4',
                medias: [{ is_origin: true, link: { url: 'https://dl.example/origin.mp4' } }],
            }),
        ).toBe('https://dl.example/web.mp4');
        expect(
            pickPikpakMediaLink({
                medias: [
                    { is_origin: false, link: { url: 'https://dl.example/transcoded.mp4' } },
                    { is_origin: true, link: { url: 'https://dl.example/origin.mp4' } },
                ],
            }),
        ).toBe('https://dl.example/origin.mp4');

        const expectedSign = `1.${createHash('md5').update('YUMx5nI8ZU8Ap8pm1.0pkgdev123s1', 'utf8').digest('hex')}`;
        expect(
            buildPikpakCaptchaSign({
                clientVersion: '1.0',
                packageName: 'pkg',
                deviceId: 'dev',
                timestamp: '123',
                salts: ['s1'],
            }),
        ).toBe(expectedSign);
    });

    test('OtakuAttitudeNetCrawler builds launch-download urls from content and download ids', () => {
        const html = [
            `<span class="fiche_id">1234</span>`,
            `<h1 itemprop="name">Series One<a href="#">x</a></h1>`,
            `<tr class="download cell_impaire bonus" id="333"><td class="cell cell_bonus">Series_Subs.rar</td><td class="cell cell_bonus">3 fois</td></tr>`,
            `<tr class="download" id="111"><td class="cell">1280×720px</td></tr>`,
            `<tr class="download cell_impaire" id="222"><td class="cell">640×480px</td></tr>`,
        ].join('');
        expect(buildOtakuDownloadUrl('1234', '111')).toBe('/launch-download-1-1234-ddl-111.html');
        expect(parseOtakuDownloadUrls(html, 'https://otaku-attitude.net/series-1234.html')).toEqual([
            {
                url: 'https://otaku-attitude.net/launch-download-1-1234-ddl-333.html',
                name: 'Series_Subs.rar',
                referer: 'https://otaku-attitude.net/series-1234.html',
            },
            {
                url: 'https://otaku-attitude.net/launch-download-1-1234-ddl-111.html',
                name: 'Series_Series One_-_111_[HD].mp4',
                referer: 'https://otaku-attitude.net/series-1234.html',
            },
            {
                url: 'https://otaku-attitude.net/launch-download-1-1234-ddl-222.html',
                name: 'Series_Series One_-_222.mp4',
                referer: 'https://otaku-attitude.net/series-1234.html',
            },
        ]);
    });

    test('PandoraTV parses vodInfo and types the signed key query', () => {
        const html = `var nextVodInfo = {"flvInfo":{"title":"Clip","filesize":123,"flv":"http://cdn.tv/abc/_user////x.flv"}};`;
        expect(parsePandoraVodInfo(html)).toEqual({
            title: 'Clip',
            filesize: 123,
            flv: 'http://cdn.tv/abc/_user////x.flv',
        });
        expect(buildPandoraContentUrl('http://www.pandora.tv/my.user/98765')).toBe(
            'http://en.channel.pandora.tv/channel/video.ptv?ch_userid=user&prgid=98765&ref=cate',
        );
        const key = '0123456789abcdef0123456789abcdef0123456789abcdef01234567';
        expect(buildPandoraKeyQuery(key, () => 0.5)).toMatch(
            /^\?key1=0123456789abcdef0123456789abcdef0123456789abcdef01234567&key2=[0-9A-F]{30}&ft=FC$/,
        );
        expect(makePandoraCookie(3, () => 0.5, 1700000000000)).toBe('1700000000000555');
    });

    test('PeerTubeCrawler reads video url/embedPath entries from the API payload', () => {
        const payload = {
            total: 2,
            data: [{ url: 'https://tube.example/videos/watch/abc' }, { embedPath: '/videos/embed/def' }, { url: '' }],
        };
        expect(parsePeerTubeVideos(payload, 'https://tube.example').map((i) => i.url)).toEqual([
            'https://tube.example/videos/watch/abc',
            'https://tube.example/videos/embed/def',
        ]);
    });

    test('RedditComCrawlerRedditMedia prefers iframe, then seek-preview, then hls', () => {
        const base = 'https://www.redditmedia.com/mediaembed/xmz9o3';
        const all = [
            `<iframe src="//www.youtube.com/embed/abc"></iframe>`,
            `<div data-seek-preview-url="https://v.redd.it/x/preview.mp4" data-hls-url="https://v.redd.it/x/hls.m3u8"></div>`,
        ].join('');
        expect(parseRedditMediaEmbed(all, base)).toBe('https://www.youtube.com/embed/abc');
        expect(parseRedditMediaEmbed(`<div data-seek-preview-url="https://v.redd.it/x/preview.mp4"></div>`, base)).toBe(
            'https://v.redd.it/x/preview.mp4',
        );
        expect(parseRedditMediaEmbed(`<div data-hls-url="https://v.redd.it/x/hls.m3u8"></div>`, base)).toBe(
            'https://v.redd.it/x/hls.m3u8',
        );
        expect(extractRedditFallbackLinks(`<a href="https://twitter.com/x/status/1">tw</a>`, base)).toEqual([
            { url: 'https://twitter.com/x/status/1', referer: base },
        ]);
    });

    test('RecordbateComProfile collects /videos slugs and its pagination link', () => {
        const html = [
            `<a href="/videos/clip-one">one</a><a href="/videos/clip-two">two</a>`,
            `<a href="/videos/clip-one">dupe</a>`,
            `<a href="/performer/name/2" class="page-link" data-ci-pagination-page="2">2</a>`,
        ].join('');
        const seen = new Set<string>();
        expect(parseRecordbateProfilePage(html, 'https://recordbate.com/performer/name', seen)).toEqual([
            { url: 'https://recordbate.com/videos/clip-one', name: 'clip-one.mp4' },
            { url: 'https://recordbate.com/videos/clip-two', name: 'clip-two.mp4' },
        ]);
        expect(findRecordbateNextPage(html, 1)).toBe('/performer/name/2');
        expect(findRecordbateNextPage(html, 2)).toBeNull();
    });

    test('RecurbateComProfile collects /video/<id>/play links, paginates and rewrites dead hosts', () => {
        const html = [
            `<a href="/video/123/play">one</a><a href="/video/456/play">two</a>`,
            `<a href="/video/123/play">dupe</a>`,
            `<a href="/performer/name/page/2">2</a>`,
        ].join('');
        const seen = new Set<string>();
        expect(parseRecurbateProfilePage(html, 'https://recu.me/performer/name', seen)).toEqual([
            { url: 'https://recu.me/video/123/play' },
            { url: 'https://recu.me/video/456/play' },
        ]);
        expect(findRecurbateNextPage(html, 'name', 1)).toBe('/performer/name/page/2');
        expect(rewriteRecurbateHost('https://recurbate.com/performer/x', ['recurbate.com'], 'recu.me')).toBe(
            'https://recu.me/performer/x',
        );
    });

    test('SaintToFolder supports the data-id and FILES JSON layouts', () => {
        const page = 'https://saint2.su/a/AbC123';
        expect(parseSaintFolderHtml(`<div data-id="file-1" data-name="clip.mp4"></div>`, page)).toEqual([
            { url: 'https://saint2.su/d/file-1', name: 'clip.mp4', referer: page },
        ]);
        expect(
            parseSaintFolderHtml(`<script>const FILES = [{"id": 77, "name": "other.mp4", "size": 10}];</script>`, page),
        ).toEqual([{ url: 'https://saint2.su/d/77', name: 'other.mp4', referer: page }]);
        expect(
            parseSaintFolderHtml(
                `<tr class="file-list__file"><a href="#" onclick="file_dwn('https://a.saint2.su/d/direct-1')"><span class="filename">old.mp4</a></a></tr>`,
                page,
            ),
        ).toEqual([{ url: 'https://a.saint2.su/d/direct-1', name: 'old.mp4', referer: page }]);
    });

    test('SexComShortsCrawler rewrites shorts.sex.com urls to the main-site url', () => {
        expect(buildSexComShortsUrl('https://shorts.sex.com/stellasedona/video/oceans-are-cool')).toBe(
            'https://www.sex.com/en/shorts/stellasedona/video/oceans-are-cool',
        );
        expect(buildSexComShortsUrl('https://www.sex.com/en/shorts/stellasedona/video/oceans-are-cool')).toBeNull();
    });

    test('ShooshtimeComCrawler recognises self-hosted urls and applies the dash workaround', () => {
        expect(isSelfHostedShooshtimeUrl('https://www.shooshtime.com/videos/123/some_clip/')).toBe(true);
        expect(isSelfHostedShooshtimeUrl('https://external.example/videos/123/some_clip')).toBe(false);
        expect(canonicalShooshtimeUrl('https://www.shooshtime.com/videos/123/some_clip')).toBe(
            'https://www.shooshtime.com/videos/123/some-clip',
        );
    });

    test('StaSh follows the JD branch order for download and media pages', () => {
        const page = 'https://www.sta.sh/abc123';
        const downloadPage = [
            `<div class="label">Download <span class="text">MP4</span></div>`,
            `<a href="https://www.sta.sh/_api/download/file?id=1">dl</a>`,
        ].join('');
        expect(extractStashMediaUrl(downloadPage, page)).toBe('https://www.sta.sh/_api/download/file?id=1');
        expect(
            extractStashMediaUrl(`<script>var p = {"src":"https://orig00.deviantart.net/clip.mp4"}</script>`, page),
        ).toBe('https://orig00.deviantart.net/clip.mp4');
        expect(extractStashMediaUrl(`<a href="https://www.sta.sh/download/abc123">dl</a>`, page)).toBe(
            'https://www.sta.sh/download/abc123',
        );
        expect(extractStashMediaUrl(`<span class="text">HTML download</span>`, page)).toBeNull();
    });

    test('Turbovid reads the download form and decodes the pipe script', () => {
        const form = [
            `<form action="http://turbovid.me/abc123456789" method="POST">`,
            `<input type="hidden" name="op" value="download1">`,
            `<input type="hidden" name="id" value="http://turbovid.me/abc123456789">`,
            `<input type="hidden" name="fname" value="clip.mp4">`,
            `<input type="hidden" name="referer" value="http://turbovid.me/">`,
            `<input type="hidden" name="hash" value="deadbeef">`,
            `</form>`,
        ].join('');
        expect(parseTurbovidForm(form)).toEqual({
            action: 'http://turbovid.me/abc123456789',
            fields: {
                op: 'download1',
                id: 'http://turbovid.me/abc123456789',
                fname: 'clip.mp4',
                referer: 'http://turbovid.me/',
                hash: 'deadbeef',
            },
        });
        const script = [
            `<script type='text/javascript'>`,
            `var a='HEAD|www|example|com|net|abc|def|SHIFT|https|TAIL';`,
            `var b='10://1.2.3.4/5/v.6';`,
            `var c=',8,0,';`,
            `</script>`,
        ].join('');
        expect(decodeTurbovidScript(script)).toBe('https://www.example.com.net/abc/v.def');
    });

    test('TwoSharedCom override prefers the tsid download url over page metadata', () => {
        const spec = getPluginSpec('hoster', 'TwoSharedCom');
        const html = [
            `<h2>clip.mp4 download</h2>`,
            `<script>var u = 'http://s3.2shared.com/download/AbCdEf12/clip.mp4?tsid=abc-123';</script>`,
            `<div style="display:none" id="hidden">http://s2.2shared.com/download/Zz9/clip2.mp4?tsid=x</div>`,
            `<script>window.location ='http://s1.2shared.com/download/AbCdEf12/clip3.mp4';</script>`,
        ].join('');
        expect(runSpecRegexes(html, spec.regexes, 'https://www.2shared.com/video/AbCdEf12/clip.html')).toEqual([
            'http://s3.2shared.com/download/AbCdEf12/clip.mp4?tsid=abc-123',
            'http://s2.2shared.com/download/Zz9/clip2.mp4?tsid=x',
            'http://s1.2shared.com/download/AbCdEf12/clip3.mp4',
        ]);
        const offline = spec.offlineRegexes ?? [];
        expect(matchesOfflineSpec('The file link that you requested is not valid', offline)).toBe(true);
        expect(matchesOfflineSpec("var msg = \\'", offline)).toBe(true);
        expect(matchesOfflineSpec('https://www.2shared.com/file/AbCdEf12/clip.mp4', offline)).toBe(false);
    });

    test('SankakucomplexCom parses API posts and picks the LAST prepare_download url', () => {
        const post = JSON.stringify([
            { id: 123, file_url: 'https://cdn.sankakucomplex.com/data/full.mp4', file_ext: 'mp4', is_premium: false },
        ]);
        expect(parseSankakuApiPost(post, '123')).toEqual({
            kind: 'ok',
            directUrl: 'https://cdn.sankakucomplex.com/data/full.mp4',
            ext: 'mp4',
            premiumOnly: false,
        });
        expect(parseSankakuApiPost('[]', '123')).toEqual({ kind: 'notfound' });
        expect(parseSankakuApiPost(JSON.stringify([{ id: 999 }]), '123')).toEqual({ kind: 'notfound' });
        expect(parseSankakuApiPost('{"code":"snackbar__content-belongs-to-premium-client"}', '123')).toEqual({
            kind: 'accountRequired',
        });

        const html = [
            `<script>Post.prepare_download(&#39;//cdn.sankakucomplex.com/data/sample.mp4&#39;, 1)</script>`,
            `<script>Post.prepare_download(&#39;//cdn.sankakucomplex.com/data/full.mp4&#39;, 2)</script>`,
            `<meta content="//cdn.sankakucomplex.com/data/og.png" property=og:image>`,
        ].join('');
        expect(extractSankakuWebsiteUrl(html, 'https://chan.sankakucomplex.com/posts/abc123')).toBe(
            'https://cdn.sankakucomplex.com/data/full.mp4',
        );
        expect(
            extractSankakuWebsiteUrl(
                `<span>Original: </span> <a class="btn" href="//cdn.sankakucomplex.com/data/orig.mp4">orig</a>`,
                'https://chan.sankakucomplex.com/posts/abc123',
            ),
        ).toBe('https://cdn.sankakucomplex.com/data/orig.mp4');
    });

    test('VideoGoogle override reads the page videoUrl escape and drops the inverted swf marker', () => {
        const spec = getPluginSpec('hoster', 'VideoGoogle');
        const page = String.raw`<script>var media = {videoUrl\x3dhttp://o-o.preferred.googlevideo.com/videoplayback?itag=18\x26thumbnailUrl:null};</script>`;
        expect(runSpecRegexes(page, spec.regexes, 'http://video.google.com/videoplay?docid=123')).toEqual([
            'http://o-o.preferred.googlevideo.com/videoplayback?itag=18',
        ]);
        const feed = `<media:content url="http://v12.lscache7.googlevideo.com/vocal.flv?docid=123&amp;x=1"/>`;
        expect(runSpecRegexes(feed, spec.regexes, 'http://video.google.com/videofeed?docid=123')).toEqual([
            'http://v12.lscache7.googlevideo.com/vocal.flv?docid=123&x=1',
        ]);
        // JD treats googleplayer.swf as an ONLINE marker; the spec engine must not report it offline.
        expect(matchesOfflineSpec('<embed src="googleplayer.swf?autoplay=1">', spec.offlineRegexes)).toBe(false);
    });

    test('VscoCoCrawler parses the single media page state', () => {
        const mediaId = '5f1c2d3e4b5a69788796a5b4';
        const referer = `https://vsco.co/alice/media/${mediaId}`;
        const state = {
            medias: {
                byId: {
                    [mediaId]: {
                        media: { id: mediaId, playbackUrl: 'https://stream.vsco.co/master.m3u8', isVideo: true },
                    },
                },
            },
        };
        const html = `<script>window.__PRELOADED_STATE__ = ${JSON.stringify(state)}</script>`;
        const parsed = extractVscoPreloadedState(html);
        expect(parsed).not.toBeNull();
        expect(parseVscoSingleMedia(parsed ?? {}, mediaId, 'alice', referer)).toEqual([
            { url: 'https://stream.vsco.co/master.m3u8', name: `alice_${mediaId}.mp4`, referer },
        ]);
    });

    test('VscoCoCrawler walks profile state and the pagination API', () => {
        const referer = 'https://vsco.co/alice';
        const state = {
            sites: { siteByUsername: { alice: { site: { id: 42 } } } },
            entities: {
                images: { img1: { id: 'img1', responsiveUrl: 'https://img.vsco.co/1.jpg', isVideo: false } },
                videos: { vid1: { id: 'vid1', videoUrl: 'https://stream.vsco.co/vid1.mp4', isVideo: true } },
            },
            medias: {
                bySiteId: {
                    '42': {
                        medias: [
                            { type: 'video', video: 'vid1' },
                            { type: 'image', image: 'img1' },
                        ],
                        nextCursor: 'cursor1',
                    },
                },
            },
            users: { currentUser: { tkn: 'token-123' } },
        };
        const profile = parseVscoProfileState(state, 'alice', referer);
        expect(profile.siteId).toBe('42');
        expect(profile.authToken).toBe('token-123');
        expect(profile.nextCursor).toBe('cursor1');
        expect(profile.items).toEqual([{ url: 'https://stream.vsco.co/vid1.mp4', name: 'alice_vid1.mp4', referer }]);

        const apiPage = parseVscoApiPage(
            {
                next_cursor: 'cursor2',
                media: [
                    {
                        type: 'video',
                        video: { _id: 'vid2', playback_url: '//stream.vsco.co/vid2/master.m3u8', is_video: true },
                    },
                    { type: 'image', image: { _id: 'img2', responsive_url: 'https://img.vsco.co/2.jpg' } },
                ],
            },
            'alice',
            referer,
        );
        expect(apiPage.nextCursor).toBe('cursor2');
        expect(apiPage.items).toEqual([
            { url: 'https://stream.vsco.co/vid2/master.m3u8', name: 'alice_vid2.mp4', referer },
        ]);
    });

    test('YandexAlbum builds the album-models request and normalizes the file url', () => {
        const itemId = '5fffffce1939c0c46ffffffe';
        expect(buildYandexAlbumItemId(`https://yadi.sk/a/AbC-123/${itemId}`)).toBe(itemId);
        expect(buildYandexAlbumItemId('https://yadi.sk/a/AbC-123')).toBeNull();
        expect(buildYandexAlbumResourceId('publicKEY', itemId)).toBe(`/album/publicKEY:${itemId}`);
        expect(extractYandexJsonString('{"sk":"abc\\/def"}', 'sk')).toBe('abc/def');
        expect(extractYandexJsonString('<html>nope</html>', 'sk')).toBeNull();
        expect(normalizeYandexAlbumFileUrl('//avatars.mds.yandex.net/get-album/1/orig')).toBe(
            'http://avatars.mds.yandex.net/get-album/1/orig',
        );
        expect(normalizeYandexAlbumFileUrl('https://avatars.mds.yandex.net/x')).toBe(
            'https://avatars.mds.yandex.net/x',
        );
        expect(normalizeYandexAlbumFileUrl('avatars.mds.yandex.net/x')).toBeNull();
    });
});
