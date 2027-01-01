import { describe, expect, test } from 'bun:test';
import { parseAdLinkFlyForm } from '../engines/adlinkfly.ts';
import { extractMediaCandidates, hasCaptchaChallenge } from '../engines/generic_media.ts';
import { parseHttpDirectoryHtml } from '../engines/http_dir_index.ts';
import { extractK2sFileId } from '../engines/k2s.ts';
import { parseKvsHtml } from '../engines/kvs.ts';
import { parsePornEmbedHtml } from '../engines/porn_embed.ts';
import { extractFc2Id } from '../engines/videofc2.ts';
import { extractXfsDirectLink, extractXfsFuid, parseXfsCountdown, parseXfsForm } from '../engines/xfs.ts';
import { extractYetiCountdown, extractYetiDownloadUrl, isYetiPasswordProtected } from '../engines/yetishare.ts';
import { required } from '../lib/required.ts';

describe('XFS engine parsers', () => {
    test('extracts 12-char FUID across embed/e/d/root paths', () => {
        expect(extractXfsFuid('https://dropload.io/embed-abc123def456.html')).toBe('abc123def456');
        expect(extractXfsFuid('https://bigwarp.io/e/abc123def456')).toBe('abc123def456');
        expect(extractXfsFuid('https://filespace.com/abc123def456/video.mp4.html')).toBe('abc123def456');
    });

    test('parses op=download1 and op=download2 forms and countdown', () => {
        const html = `
            <form method="POST" action="/dl">
                <input type="hidden" name="op" value="download2">
                <input type="hidden" name="id" value="abc123def456">
                <input type="hidden" name="rand" value="xyz999">
            </form>
            <span id="countdown">Please wait <span class="seconds">5</span> sec</span>
        `;
        const form = parseXfsForm(html, 'download2');
        expect(form).not.toBeNull();
        expect(form?.action).toBe('/dl');
        expect(form?.fields.id).toBe('abc123def456');
        expect(form?.fields.rand).toBe('xyz999');
        expect(parseXfsCountdown(html)).toBe(5);
    });

    test('extracts direct download link and packed JS HLS source', () => {
        const html = `<a id="direct_link" href="https://s1.host.example/d/token123/movie.mp4">Download</a>`;
        expect(extractXfsDirectLink(html, 'https://host.example/abc123def456')).toBe(
            'https://s1.host.example/d/token123/movie.mp4',
        );

        const packedHtml = `<script>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('0:[{1:"2://3.4/5/6.7",8:"9"}]',10,10,'sources|file|https|cdn|xfs|hls|master|m3u8|label|1080p'.split('|'),0,{}))</script>`;
        const cands = extractMediaCandidates(packedHtml, 'https://xfs.example/embed-abc123def456.html');
        expect(cands.length).toBeGreaterThan(0);
        expect(required(cands[0]).url).toBe('https://cdn.xfs/hls/master.m3u8');
        expect(required(cands[0]).quality).toBe(1080);
    });
});

describe('KVS engine parser', () => {
    test('decrypts function/0/ URLs and picks highest quality', () => {
        const html = `
            <script>
            var flashvars = {
                video_title: 'Sample KVS Clip',
                license_code: '$541289012345678',
                video_url: 'function/0/https://cdn.kvs.test/get_file/1/0123456789abcdef0123456789abcdef9999/100/100_480p.mp4/',
                video_url_text: '480p',
                video_alt_url: 'https://cdn.kvs.test/get_file/1/plain/100_1080p.mp4/',
                video_alt_url_text: '1080p'
            };
            </script>
        `;
        const parsed = parseKvsHtml(html, 'https://kvs.test/videos/100/sample/');
        expect(parsed).not.toBeNull();
        expect(parsed?.quality).toBe(1080);
        expect(parsed?.url).toBe('https://cdn.kvs.test/get_file/1/plain/100_1080p.mp4/');
        expect(parsed?.title).toBe('Sample KVS Clip');
    });
});

describe('YetiShare engine parsers', () => {
    test('extracts download_token, countdown, and detects password prompt', () => {
        const html = `
            <script>var seconds = 3; window.location = "https://yeti.test/file.mp4?download_token=tok_abc";</script>
        `;
        expect(extractYetiDownloadUrl(html, 'https://yeti.test/abc')).toBe(
            'https://yeti.test/file.mp4?download_token=tok_abc',
        );
        expect(extractYetiCountdown(html)).toBe(3);

        const pwHtml = `<form><input id="filePassword" name="filePassword" type="password"></form>`;
        expect(isYetiPasswordProtected(pwHtml)).toBe(true);
    });
});

describe('PornEmbedParser engine', () => {
    test('extracts multiple external mirror iframes while filtering ads and self-loops', () => {
        const html = `
            <title>Cool Video</title>
            <iframe src="https://ads.doubleclick.net/banner"></iframe>
            <iframe src="https://mixdrop.co/e/abc123"></iframe>
            <iframe data-src="https://streamtape.com/e/xyz789"></iframe>
            <iframe src="https://site.test/sidebar"></iframe>
        `;
        const res = parsePornEmbedHtml(html, 'https://site.test/watch/1', 'site.test');
        expect(res.title).toBe('Cool Video');
        expect(res.items.map((i) => i.url)).toEqual(['https://mixdrop.co/e/abc123', 'https://streamtape.com/e/xyz789']);
    });
});

describe('AdLinkFly engine parser', () => {
    test('parses #go-link CSRF form and timer', () => {
        const html = `
            <span id="timer">5</span>
            <form id="go-link" action="/links/go" method="POST">
                <input type="hidden" name="_csrfToken" value="tok123">
                <input type="hidden" name="ad_form_data" value="payload456">
            </form>
        `;
        const form = parseAdLinkFlyForm(html);
        expect(form).not.toBeNull();
        expect(form?.action).toBe('/links/go');
        expect(form?.fields._csrfToken).toBe('tok123');
        expect(form?.fields.ad_form_data).toBe('payload456');
        expect(form?.waitSeconds).toBe(5);
        expect(hasCaptchaChallenge(html)).toBe(false);
    });
});

describe('Micro-engines', () => {
    test('parses HTTP directory index for media files only', () => {
        const html = `
            <a href="../">Parent Directory</a>
            <a href="ep01.mkv">Episode 1</a>
            <a href="ep02.mp4">Episode 2</a>
            <a href="readme.txt">README</a>
        `;
        const items = parseHttpDirectoryHtml(html, 'https://files.example.org/shows/');
        expect(items.length).toBe(2);
        expect(required(items[0]).url).toBe('https://files.example.org/shows/ep01.mkv');
        expect(required(items[1]).url).toBe('https://files.example.org/shows/ep02.mp4');
    });

    test('extracts K2S and FC2 IDs', () => {
        expect(extractK2sFileId('https://k2s.cc/file/abc123def4567/video.mp4')).toBe('abc123def4567');
        expect(extractFc2Id('https://video.fc2.com/content/20250101AbCdEf')).toBe('20250101AbCdEf');
    });
});
