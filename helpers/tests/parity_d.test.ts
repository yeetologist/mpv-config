import { describe, expect, test } from 'bun:test';
import { parseYandexFolderPayload } from '../plugins/decrypters/DiskYandexNetFolder.ts';
import { parseFEmbedApiResponse, parseFEmbedSourceTags } from '../plugins/decrypters/FEmbedDecrypter.ts';
import { normalizeFilemoonUrl } from '../plugins/decrypters/FilemoonSxCrawler.ts';
import { extractXfsLinks, parseXfsPagination } from '../plugins/decrypters/GenericXFileShareProFolder.ts';
import { parseGooglePhotosShareIds } from '../plugins/decrypters/GooglePhotosCrawler.ts';
import {
    buildTeraboxListUrl,
    parseTeraboxListPage,
    parseTeraboxShareUrl,
} from '../plugins/decrypters/TeraboxComFolder.ts';
import {
    parseVoeFolderFileIds,
    parseVoeFolderMaxPage,
    parseVoeFolderTitle,
} from '../plugins/decrypters/VoeSxCrawler.ts';
import { buildBoxRepresentationUrl, parseBoxRequestToken } from '../plugins/hosters/BoxCom.ts';
import { BYSE_API_BASE, extractByseFid } from '../plugins/hosters/BysejikuarCom.ts';
import { buildYandexDownloadUrl } from '../plugins/hosters/DiskYandexNet.ts';
import { extractGDriveFileId, extractGDriveResourceKey } from '../plugins/hosters/GoogleDrive.ts';
import { extractGooglePhotosImageUrl, extractGooglePhotosVideoUrl } from '../plugins/hosters/GooglePhotos.ts';
import { kwikPageUrl } from '../plugins/hosters/KwikCx.ts';
import { extractLinkboxItemId } from '../plugins/hosters/LinkboxTo.ts';
import { extractLixstreamIds } from '../plugins/hosters/LixstreamCom.ts';
import { extractMixdropEmbedUrl, parseMixdropTicket } from '../plugins/hosters/MixdropCo.ts';
import { parseMotherlessHtml } from '../plugins/hosters/MotherLessCom.ts';
import { extractRtlcmsStreamUrl } from '../plugins/hosters/RTLCms.ts';
import {
    buildVideoFc2Name,
    extractVideoFc2Id,
    extractVideoFc2Token,
    pickVideoFc2Stream,
} from '../plugins/hosters/VideoLaxdCom.ts';
import {
    extractVideqDoodstreamIframe,
    extractVideqPlayerStream,
    parseVideqBootstrap,
    parseVideqEmbed,
    videqContentUrl,
} from '../plugins/hosters/VideqCom.ts';
import { cleanVoeTitle, extractVoeFuid, extractVoeStreamFromHtml } from '../plugins/hosters/VoeSx.ts';

describe('parity batch D: hoster pure parsers', () => {
    test('BysejikuarCom uses the fixed API host and parses the fid', () => {
        expect(BYSE_API_BASE).toBe('https://bysejikuar.com/api');
        expect(extractByseFid('https://filemoon.sx/d/abcdef123456')).toBe('abcdef123456');
        expect(extractByseFid('https://filemoon.sx/e/zzz')).toBeNull();
    });

    test('KwikCx rewrites /e/ embeds to /f/', () => {
        expect(kwikPageUrl('https://kwik.cx/e/abc123')).toBe('https://kwik.cx/f/abc123');
        expect(kwikPageUrl('https://kwik.cx/f/abc123')).toBe('https://kwik.cx/f/abc123');
    });

    test('DiskYandexNet builds the .com public download API URL', () => {
        const url = buildYandexDownloadUrl('https://disk.yandex.com/d/ABC');
        expect(url.startsWith('https://cloud-api.yandex.com/v1/disk/public/resources/download?public_key=')).toBe(true);
        expect(url).toContain(encodeURIComponent('https://disk.yandex.com/d/ABC'));
    });

    test('LinkboxTo extracts itemId', () => {
        expect(extractLinkboxItemId('https://www.linkbox.to/file/abc123XYZ')).toBe('abc123XYZ');
        expect(extractLinkboxItemId('https://linkbox.to/f-detail/xyz_9')).toBe('xyz_9');
    });

    test('MotherLessCom tries addVariable, motherlessmedia, then __fileurl', () => {
        expect(parseMotherlessHtml(`addVariable('file', 'https://cdn.test/a.mp4')`)).toBe('https://cdn.test/a.mp4');
        expect(parseMotherlessHtml(`"https://x.motherlessmedia.com/v/clip-720p.mp4"`)).toBe(
            'https://x.motherlessmedia.com/v/clip-720p.mp4',
        );
        expect(parseMotherlessHtml(`var __fileurl = 'https://cdn.test/b.mp4';`)).toBe('https://cdn.test/b.mp4');
        expect(parseMotherlessHtml('nothing here')).toBeNull();
    });

    test('RTLCms prefers the mp4url JSON field', () => {
        const cfg = `data-player-layer-cfg='{"videoinfo":{"mp4url":"https:\\/\\/cdn.test\\/live.mp4"}}'`;
        expect(extractRtlcmsStreamUrl(cfg)).toBe('https://cdn.test/live.mp4');
        expect(extractRtlcmsStreamUrl(`var videoinfo = {"mp4url":"https://cdn.test/x.mp4"};`)).toBe(
            'https://cdn.test/x.mp4',
        );
        expect(extractRtlcmsStreamUrl('<html></html>')).toBeNull();
    });

    test('GoogleDrive forwards resourcekey', () => {
        const url = 'https://drive.google.com/file/d/abc123456789012345/view?resourcekey=KEY_1';
        expect(extractGDriveFileId(url)).toBe('abc123456789012345');
        expect(extractGDriveResourceKey(url)).toBe('KEY_1');
        expect(extractGDriveResourceKey('https://drive.google.com/file/d/abc123456789012345/view')).toBeNull();
    });

    test('GooglePhotos parses video and image forms', () => {
        expect(extractGooglePhotosVideoUrl('"https://video-downloads.googleusercontent.com/xyz123"')).toBe(
            'https://video-downloads.googleusercontent.com/xyz123',
        );
        expect(extractGooglePhotosVideoUrl('https://video.googleusercontent.com/AbC_12=x')).toBe(
            'https://video.googleusercontent.com/AbC_12=m22?c=WEB',
        );
        expect(extractGooglePhotosImageUrl('https://lh3.googleusercontent.com/abcdefghijklmnopqrstuvwxyz012345')).toBe(
            'https://lh3.googleusercontent.com/abcdefghijklmnopqrstuvwxyz012345=dv',
        );
    });

    test('MixdropCo maps genticket responses', () => {
        expect(parseMixdropTicket({ url: 'https://s1.mixdrop.co/v/clip.mp4' })).toEqual({
            kind: 'url',
            url: 'https://s1.mixdrop.co/v/clip.mp4',
        });
        expect(parseMixdropTicket({ msg: 'Failed captcha verification. Please try again.' })).toEqual({
            kind: 'captcha',
        });
        expect(parseMixdropTicket({ msg: 'File not found' })).toEqual({ kind: 'offline' });
        expect(parseMixdropTicket({ msg: 'boom' })).toEqual({ kind: 'error', message: 'boom' });
        expect(extractMixdropEmbedUrl(`MDCore.wurl="//s2.mixdrop.co/v/x.mp4"`, 'https://mixdrop.co/e/abc')).toBe(
            'https://s2.mixdrop.co/v/x.mp4',
        );
    });
});

describe('parity batch D: decrypter pure parsers', () => {
    test('LixstreamCom parses ?p=&f= folder params', () => {
        const ids = extractLixstreamIds('https://videy.tv/e/abc12345?p=9988&f=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
        expect(ids).toEqual({ suid: '9988', sid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' });
    });

    test('FEmbedDecrypter scrapes <source> tags and decodes string data', () => {
        const html = '<video><source src="https://cdn.test/720.mp4" type="video/mp4" title="720p"></video>';
        expect(parseFEmbedSourceTags(html, 'https://fembed.com/v/abc')).toEqual([
            { url: 'https://cdn.test/720.mp4', name: 'FEmbed 720p' },
        ]);

        const items = parseFEmbedApiResponse({
            success: true,
            data: JSON.stringify([
                { file: 'https://cdn.test/480.mp4', label: '480p' },
                { file: 'https://cdn.test/1080.mp4', label: '1080p' },
            ]),
        });
        expect(items[0]).toEqual({ url: 'https://cdn.test/1080.mp4', name: 'FEmbed 1080p' });
    });

    test('FilemoonSxCrawler normalizes non-d/e paths to /e/', () => {
        expect(normalizeFilemoonUrl('https://filemoon.sx/abcd/xyz')).toBe('https://filemoon.sx/e/xyz');
        expect(normalizeFilemoonUrl('https://filemoon.sx/d/xyz')).toBe('https://filemoon.sx/d/xyz');
        expect(normalizeFilemoonUrl('https://filemoon.sx/e/xyz')).toBe('https://filemoon.sx/e/xyz');
    });

    test('GenericXFileShareProFolder parses links and pagination', () => {
        const html = `
            <a href="https://host.test/abcdef123456">File One.mp4</a>
            <a href="https://host.test/abcdef123456">dupe</a>
            <script>setPagination('.files_paging', {op:'user_public', usr_login:'bob', fld_id:'123', token:'tok', total:'42'});</script>`;
        const items = extractXfsLinks(html, 'https://host.test/folder/abc');
        expect(items).toEqual([
            { url: 'https://host.test/abcdef123456', name: 'File One.mp4', referer: 'https://host.test/folder/abc' },
        ]);
        expect(parseXfsPagination(html)).toEqual({
            op: 'user_public',
            usr_login: 'bob',
            fld_id: '123',
            token: 'tok',
            total: 42,
        });
        expect(parseXfsPagination('<html></html>')).toBeNull();
    });

    test('GooglePhotosCrawler extracts share item IDs', () => {
        const html =
            'x[["AbCdEfGhIjKlMnOpQrStUv12",["https://lh3.googleusercontent.com/a"],' +
            '["ZyXwVuTsRqPoNmLkJiHgFe34",["https://lh3.googleusercontent.com/b"]]';
        expect(parseGooglePhotosShareIds(html)).toEqual(['AbCdEfGhIjKlMnOpQrStUv12', 'ZyXwVuTsRqPoNmLkJiHgFe34']);
    });

    test('DiskYandexNetFolder parses folder payloads', () => {
        const parsed = parseYandexFolderPayload({
            name: 'My Folder',
            type: 'dir',
            _embedded: {
                total: 1,
                items: [
                    { name: 'a.mp4', type: 'file', file: 'https://downloader.disk.yandex.com/a.mp4' },
                    { name: 'sub', type: 'dir' },
                ],
            },
        });
        expect(parsed.title).toBe('My Folder');
        expect(parsed.items).toEqual([{ url: 'https://downloader.disk.yandex.com/a.mp4', name: 'a.mp4' }]);
    });
});

describe('parity batch D: Box request token and representation URL', () => {
    test('parseBoxRequestToken handles both config forms', () => {
        expect(parseBoxRequestToken(`Box.config.requestToken = 'TOK123'`)).toBe('TOK123');
        expect(parseBoxRequestToken(`{"requestToken":"TOK456"}`)).toBe('TOK456');
        expect(parseBoxRequestToken('nope')).toBeNull();
    });

    test('buildBoxRepresentationUrl rewrites dash to mp4 and carries tokens', () => {
        const url = buildBoxRepresentationUrl(
            '123',
            '456',
            [{ representation: 'dash', content: { url_template: 'https://public.boxcloud.com/x/dash/manifest.mpd' } }],
            'READ_TOKEN',
            'sharedkey',
        );
        expect(url).toContain('https://public.boxcloud.com/x/mp4/manifest.mpd?');
        expect(url).toContain('access_token=READ_TOKEN');
        expect(url).toContain(encodeURIComponent('https://app.box.com/s/sharedkey'));
    });
});

describe('parity batch D: TeraboxComFolder share list', () => {
    test('parseTeraboxShareUrl reads surl, dir/path and numeric fsid', () => {
        expect(parseTeraboxShareUrl('https://terabox.com/web/share/link?surl=AbC123&dir=%2Fsub&fsid=42')).toEqual({
            surl: 'AbC123',
            dir: '/sub',
            fsid: '42',
        });
        expect(parseTeraboxShareUrl('https://terabox.com/sharing/link?surl=AbC123&path=%2Fx&fsid=nan')).toEqual({
            surl: 'AbC123',
            dir: '/x',
            fsid: null,
        });
        expect(parseTeraboxShareUrl('https://terabox.com/s/1AbCdEfGhIjKlMnOpQr')).toEqual({
            surl: 'AbCdEfGhIjKlMnOpQr',
            dir: null,
            fsid: null,
        });
        expect(parseTeraboxShareUrl('https://terabox.com/folder/1')).toBeNull();
    });

    test('buildTeraboxListUrl uses root on the first level, dir+fid below it', () => {
        const root = new URL(buildTeraboxListUrl('https://terabox.com', { surl: 'AbC', dir: null, fsid: null }, 2));
        expect(root.pathname).toBe('/share/list');
        expect(root.searchParams.get('app_id')).toBe('250528');
        expect(root.searchParams.get('channel')).toBe('dubox');
        expect(root.searchParams.get('shorturl')).toBe('AbC');
        expect(root.searchParams.get('root')).toBe('1');
        expect(root.searchParams.get('page')).toBe('2');
        expect(root.searchParams.get('num')).toBe('20');

        const sub = new URL(buildTeraboxListUrl('https://terabox.com', { surl: 'AbC', dir: '/sub dir', fsid: '7' }, 1));
        expect(sub.searchParams.get('root')).toBeNull();
        expect(sub.searchParams.get('dir')).toBe('/sub dir');
        expect(sub.searchParams.get('fid')).toBe('7');
    });

    test('parseTeraboxListPage maps errno and entries', () => {
        const page = parseTeraboxListPage({
            errno: 0,
            list: [
                { isdir: 0, dlink: 'https://d.terabox.com/file/a.mp4', server_filename: 'a.mp4' },
                { isdir: 1, server_filename: 'sub' },
            ],
        });
        expect(page.errno).toBe(0);
        expect(page.list).toHaveLength(2);
        expect(parseTeraboxListPage({ errno: -9 }).errno).toBe(-9);
        expect(parseTeraboxListPage({ errno: '400210' }).errno).toBe(400210);
        expect(parseTeraboxListPage(null).list).toEqual([]);
    });
});

describe('parity batch D: VoeSx and VoeSxCrawler', () => {
    test('extractVoeFuid handles /e/, /embed- and bare paths', () => {
        expect(extractVoeFuid('https://voe.sx/e/abcd12345678')).toBe('abcd12345678');
        expect(extractVoeFuid('https://voe.sx/embed-abcd12345678.html')).toBe('abcd12345678');
        expect(extractVoeFuid('https://voe.sx/abcd12345678/title.html')).toBe('abcd12345678');
        expect(extractVoeFuid('https://voe.sx/folder/abc')).toBeNull();
    });

    test('extractVoeStreamFromHtml follows JD branch order', () => {
        expect(extractVoeStreamFromHtml(`sources = {"mp4": "https://cdn.test/a.mp4"}`)).toBe('https://cdn.test/a.mp4');
        expect(extractVoeStreamFromHtml(`sources = {'hls': 'https://cdn.test/a.m3u8'}`)).toBe(
            'https://cdn.test/a.m3u8',
        );
        expect(extractVoeStreamFromHtml(`<script src="https://cdn.test/engine/hls/abc/master.m3u8"></script>`)).toBe(
            'https://cdn.test/engine/hls/abc/master.m3u8',
        );

        const hls = 'https://cdn.voe.example/hls/master.m3u8';
        const b64 = Buffer.from(hls, 'utf8').toString('base64');
        expect(extractVoeStreamFromHtml(`var sources = {'hls': '${b64}'};`)).toBe(hls);

        const reversedJson = [...JSON.stringify({ file: 'https://cdn.test/file.m3u8' })].reverse().join('');
        const reversedPayload = Buffer.from(reversedJson, 'utf8').toString('base64');
        expect(extractVoeStreamFromHtml(`var wc0 = '${reversedPayload}';`)).toBe('https://cdn.test/file.m3u8');
        expect(extractVoeStreamFromHtml('<html>nothing</html>')).toBeNull();
    });

    test('cleanVoeTitle strips the VOE CDN suffix', () => {
        expect(cleanVoeTitle('My Clip - VOE | Content Delivery Network (CDN) & Video Cloud')).toBe('My Clip');
        expect(cleanVoeTitle(' My Clip ')).toBe('My Clip');
    });

    test('VoeSxCrawler parses folder ids, pagination and title', () => {
        const html = `
            <h1>Folder Title</h1>
            <a href="/abcd12345678">One</a><a href="/abcd12345678">dupe</a>
            <a href="/zyxw98765432">Two</a>
            <a href="/folder/abc?page=2">2</a><a href="/folder/abc?page=5">5</a>`;
        expect(parseVoeFolderFileIds(html)).toEqual(['abcd12345678', 'zyxw98765432']);
        expect(parseVoeFolderMaxPage(html, 'abc')).toBe(5);
        expect(parseVoeFolderTitle(html, 'abc')).toBe('Folder Title');
    });
});

describe('parity batch D: VideoLaxdCom (VideoFCTwoCore)', () => {
    test('extractVideoFc2Id reads content paths', () => {
        expect(extractVideoFc2Id('https://video.laxd.com/a/content/1234567')).toBe('1234567');
        expect(extractVideoFc2Id('https://video.laxd.com/en/a/content/7654321')).toBe('7654321');
        expect(extractVideoFc2Id('https://video.laxd.com/')).toBeNull();
    });

    test('extractVideoFc2Token reads the 32-hex access token', () => {
        const html = `<script>var x = ['ae' , '0123456789abcdef0123456789abcdef'];</script>`;
        expect(extractVideoFc2Token(html)).toBe('0123456789abcdef0123456789abcdef');
        expect(extractVideoFc2Token(`x = ['ae', 'short']`)).toBeNull();
    });

    test('pickVideoFc2Stream prefers hq, then nq/lq, then HLS master', () => {
        expect(pickVideoFc2Stream({ hq: 'h', nq: 'n', master: 'm' })).toBe('h');
        expect(pickVideoFc2Stream({ nq: 'n', master: 'm' })).toBe('n');
        expect(pickVideoFc2Stream({ lq: 'l', master: 'm' })).toBe('l');
        expect(pickVideoFc2Stream({ master: 'm' })).toBe('m');
        expect(pickVideoFc2Stream({})).toBeNull();
    });

    test('buildVideoFc2Name mirrors JD sanitizing', () => {
        expect(buildVideoFc2Name('Title: Part 1', 'uploader')).toBe('uploader_Title__Part_1.mp4');
        expect(buildVideoFc2Name('Solo&amp;Clip', undefined)).toBe('Solo&Clip.mp4');
        expect(buildVideoFc2Name(undefined, 'uploader')).toBeNull();
    });
});

describe('parity batch D: VideqCom player chain', () => {
    test('videqContentUrl rewrites /e/ to /d/', () => {
        expect(videqContentUrl('https://videq.com/e/abcd12345678')).toBe('https://videq.com/d/abcd12345678');
        expect(videqContentUrl('https://videq.com/d/abcd12345678')).toBe('https://videq.com/d/abcd12345678');
    });

    test('parseVideqBootstrap concatenates both iframe JS parts', () => {
        const html = `<script>
            var id = 'abcd12345678';
            player.add('videq_iframe', 'https://embed.video-src.com/iframe?id=');
            player.add('length', 'deadbeef');
        </script>`;
        expect(parseVideqBootstrap(html)).toEqual({
            fuid: 'abcd12345678',
            iframeUrl: 'https://embed.video-src.com/iframe?id=deadbeef',
        });
        expect(parseVideqBootstrap('<html></html>')).toEqual({ fuid: null, iframeUrl: null });
    });

    test('parseVideqEmbed reads baseURL and playerPath', () => {
        const html = `<script>
            var baseURL = "https://embed.video-src.com/";
            var playerPath = 'vplayer?id=abc';
        </script>`;
        expect(parseVideqEmbed(html)).toEqual({
            baseUrl: 'https://embed.video-src.com/',
            playerPath: 'vplayer?id=abc',
        });
        expect(parseVideqEmbed('<html></html>')).toEqual({ baseUrl: null, playerPath: null });
    });

    test('extractVideqPlayerStream supports both JD source formats', () => {
        expect(extractVideqPlayerStream(`sources = ["l", "https://cdn.test/master.m3u8"];`)).toBe(
            'https://cdn.test/master.m3u8',
        );
        expect(extractVideqPlayerStream(`player = { objectKey: "abc/def.mp4" };`)).toBe(
            'https://img.video-src.com/abc/def.mp4',
        );
        expect(extractVideqPlayerStream('<html></html>')).toBeNull();
    });

    test('extractVideqDoodstreamIframe returns the embedded doodstream URL', () => {
        const html = `<iframe src="https://dood.re/e/xyz987" allowfullscreen></iframe>`;
        expect(extractVideqDoodstreamIframe(html)).toBe('https://dood.re/e/xyz987');
        expect(extractVideqDoodstreamIframe('<html></html>')).toBeNull();
    });
});
