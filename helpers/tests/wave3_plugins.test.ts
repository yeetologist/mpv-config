import { describe, expect, test } from 'bun:test';
import { createCipheriv } from 'node:crypto';
import { parseFuckingfastHtml } from '../plugins/hosters/FuckingfastCo.ts';
import { extractGDriveFileId } from '../plugins/hosters/GoogleDrive.ts';
import { parseKemonoPostUrl } from '../plugins/hosters/KemonoParty.ts';
import { parseKrakenfilesForm } from '../plugins/hosters/KrakenfilesCom.ts';
import { decryptLixstreamUrl, extractLixstreamIds } from '../plugins/hosters/LixstreamCom.ts';
import { extractMissavPlaylistUrl } from '../plugins/hosters/MissavCom.ts';
import { extractMixdropEmbedUrl } from '../plugins/hosters/MixdropCo.ts';
import { parseMotherlessHtml } from '../plugins/hosters/MotherLessCom.ts';
import { parseOkRuHtml } from '../plugins/hosters/OkRu.ts';
import { encodeOneDriveShareToken } from '../plugins/hosters/OneDriveLiveCom.ts';
import { extractPCloudCode } from '../plugins/hosters/PCloudCom.ts';
import { parseStreamtapeHtml } from '../plugins/hosters/StreamtapeCom.ts';
import { extractTeraboxShortUrl } from '../plugins/hosters/TeraboxCom.ts';
import { extractVoeHlsFromHtml } from '../plugins/hosters/VoeSx.ts';

describe('Wave 3A video hoster parsers', () => {
    test('LixstreamCom AES-256-CBC decryption and URL ID parsing', () => {
        const key = Buffer.from('GNgN1lHXIFCQd8hSEZIeqozKInQTFNXj', 'utf8');
        const iv = Buffer.from('2Xk4dLo38c9Z2Q2a', 'utf8');
        const cipher = createCipheriv('aes-256-cbc', key, iv);
        const rawUrl = 'https://cdn.example.com/xbox-streaming/12345/video.mp4';
        const enc = Buffer.concat([cipher.update(rawUrl, 'utf8'), cipher.final()]).toString('base64');

        expect(decryptLixstreamUrl(enc)).toBe(rawUrl);
        expect(extractLixstreamIds('https://videy.tv/s/abc123')).toEqual({ shortId: 'abc123' });
        expect(extractLixstreamIds('https://lixstream.com/s/user1/file2')).toEqual({ suid: 'user1', sid: 'file2' });
    });

    test('MixdropCo extracts packed MDCore.wurl', () => {
        const packed = `eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('0.1="//2.3.4/5/6.7";',8,8,'MDCore|wurl|s1|mixdrop|co|v|clip|mp4'.split('|'),0,{}))`;
        expect(extractMixdropEmbedUrl(packed, 'https://mixdrop.co/e/abc')).toBe('https://s1.mixdrop.co/v/clip.mp4');
    });

    test('StreamtapeCom applies JS token correction', () => {
        const html = `
            <div id="robotlink">//streamtape.com/get_video?id=abc&expires=999&ip=1.2.3.4&token=WRONG</div>
            <script>document.getElementById('robotlink').innerHTML = '&token=RIGHT_TOKEN_123';</script>
        `;
        const url = parseStreamtapeHtml(html);
        expect(url).toContain('https://streamtape.com/get_video?');
        expect(url).toContain('token=RIGHT_TOKEN_123');
        expect(url).toContain('stream=1');
    });

    test('VoeSx decodes base64 hls source', () => {
        const hls = 'https://cdn.voe.example/hls/master.m3u8';
        const b64 = Buffer.from(hls, 'utf8').toString('base64');
        expect(extractVoeHlsFromHtml(`var sources = {'hls': '${b64}'};`)).toBe(hls);
    });

    test('OkRu parses OKVideo data-options and selects highest quality', () => {
        const meta = JSON.stringify({
            movie: { title: 'OK Clip' },
            videos: [
                { name: 'sd', url: 'https://cdn.ok.ru/480.mp4' },
                { name: 'full', url: 'https://cdn.ok.ru/1080.mp4' },
                { name: 'hd', url: 'https://cdn.ok.ru/720.mp4' },
            ],
        });
        const opts = JSON.stringify({ flashvars: { metadata: meta } }).replace(/"/g, '&quot;');
        const html = `<div data-module="OKVideo" data-options="${opts}"></div>`;
        expect(parseOkRuHtml(html)).toEqual({ url: 'https://cdn.ok.ru/1080.mp4', title: 'OK Clip' });
    });

    test('MissavCom and MotherLessCom parsers', () => {
        const missHtml = `const source = 'https://nineyu.com/11111111-2222-3333-4444-555555555555/video.m3u8';`;
        expect(extractMissavPlaylistUrl(missHtml)).toBe(
            'https://surrit.com/11111111-2222-3333-4444-555555555555/playlist.m3u8',
        );
        expect(parseMotherlessHtml(`var __fileurl = 'https://cdn.motherlessmedia.com/v.mp4';`)).toBe(
            'https://cdn.motherlessmedia.com/v.mp4',
        );
    });
});

describe('Wave 3B cloud & file hoster parsers', () => {
    test('GoogleDrive, OneDrive, PCloud, Terabox, Kemono URL parsers', () => {
        expect(extractGDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view')).toBe(
            '1AbCdEfGhIjKlMnOpQrStUvWxYz',
        );
        expect(encodeOneDriveShareToken('https://1drv.ms/v/s!test').startsWith('u!')).toBe(true);
        expect(extractPCloudCode('https://e.pcloud.link/publink/show?code=XZ12345')).toEqual({
            code: 'XZ12345',
            eu: true,
        });
        expect(extractTeraboxShortUrl('https://terabox.com/s/1AbCdEfGhIjKlMnOpQr')).toBe('AbCdEfGhIjKlMnOpQr');
        expect(parseKemonoPostUrl('https://kemono.su/patreon/user/12345/post/99999')).toEqual({
            origin: 'https://kemono.su',
            service: 'patreon',
            userId: '12345',
            postId: '99999',
        });
    });

    test('FuckingfastCo and KrakenfilesCom HTML parsers', () => {
        expect(parseFuckingfastHtml(`window.open("https://fuckingfast.co/dl/abc123")`)).toBe(
            'https://fuckingfast.co/dl/abc123',
        );
        const kfHtml = `<form data-file-hash="abcd1234"><input type="hidden" name="token" value="tok_xyz"></form>`;
        expect(parseKrakenfilesForm(kfHtml)).toEqual({ hash: 'abcd1234', token: 'tok_xyz' });
    });
});
