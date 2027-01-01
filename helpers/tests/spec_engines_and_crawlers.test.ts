import { describe, expect, test } from 'bun:test';
import { dirname } from 'node:path';
import { extractDirectFileUrlFromHtml, findMatchingForm } from '../engines/jd_file_spec.ts';
import { extractFolderItemsFromHtml } from '../engines/jd_folder_spec.ts';
import { extractRedirectTargetsFromHtml } from '../engines/jd_redirector_spec.ts';
import { extractVideoFromSpecHtml } from '../engines/jd_video_spec.ts';
import { auditCoverage, sanitizeJavaRegexToJs } from '../jd_catalog_builder.ts';
import { required } from '../lib/required.ts';
import { loadPluginSpecs } from '../lib/spec_loader.ts';
import { parseYandexFolderPayload } from '../plugins/decrypters/DiskYandexNetFolder.ts';
import { parseFEmbedApiResponse } from '../plugins/decrypters/FEmbedDecrypter.ts';
import { parseGDriveFolderHtml } from '../plugins/decrypters/GoogleDriveCrawler.ts';
import { rewriteInvidiousToYoutube } from '../plugins/decrypters/Invidious.ts';
import { extractKemonoMediaItems } from '../plugins/decrypters/KemonoPartyCrawler.ts';
import { parseLixstreamFolderResponse } from '../plugins/decrypters/LixstreamComFolder.ts';
import { parseOneFichierFolderHtml } from '../plugins/decrypters/OneFichierComFolder.ts';
import { flattenPCloudFiles } from '../plugins/decrypters/PCloudComFolder.ts';
import { extractCtFileId } from '../plugins/hosters/CtDiskCom.ts';
import { extractLinkboxItemId } from '../plugins/hosters/LinkboxTo.ts';
import { parseMyzukaAudioUrl } from '../plugins/hosters/MyzukaClub.ts';

const MPV_DIR = dirname(dirname(dirname(import.meta.path)));

describe('Wave 9 completeness & spec regex integrity', () => {
    test('100% of eligible plugins from target list are implemented (eligible_remaining === 0)', () => {
        const audit = auditCoverage(MPV_DIR);
        expect(audit.target_total).toBe(2035);
        expect(audit.eligible_remaining).toBe(0);
        expect(audit.already_implemented + audit.excluded + audit.eligible_implemented).toBe(audit.target_total);
        expect(audit.hoster_domains_active).toBeGreaterThan(1500);
        expect(audit.decrypter_domains_active).toBeGreaterThan(500);
    });

    test('every regex in jd_plugin_specs.json compiles cleanly as JS RegExp', () => {
        const specs = loadPluginSpecs();
        const keys = Object.keys(specs);
        expect(keys.length).toBeGreaterThan(500);
        for (const spec of Object.values(specs)) {
            for (const r of spec.regexes ?? []) {
                expect(() => new RegExp(r, 'gi')).not.toThrow();
            }
            for (const r of spec.offlineRegexes ?? []) {
                expect(() => new RegExp(r, 'i')).not.toThrow();
            }
        }
    });

    test('sanitizeJavaRegexToJs strips Java inline flags and rejects unsupported constructs', () => {
        expect(sanitizeJavaRegexToJs('(?i)https?://cdn\\.example\\.com/([^"]+\\.mp4)')).toBe(
            'https?://cdn\\.example\\.com/([^"]+\\.mp4)',
        );
        expect(sanitizeJavaRegexToJs('foo++bar')).toBeNull();
        expect(sanitizeJavaRegexToJs('(?>abc)def')).toBeNull();
    });
});

describe('Wave 4 declarative spec engines', () => {
    test('jd_video_spec extracts media from spec regexes & JSON keys', () => {
        const html = `<title>Clip</title><script>var cfg = {"video_url": "https://cdn.test/v/1080.m3u8"};</script>`;
        const res = extractVideoFromSpecHtml(html, 'https://tube.test/watch/1', { jsonKeys: ['video_url'] });
        expect(res).toEqual({ url: 'https://cdn.test/v/1080.m3u8', title: 'Clip' });
    });

    test('jd_file_spec finds matching download form and direct link', () => {
        const html = `<form action="/dl/go" method="POST"><input type="hidden" name="id" value="42"></form>`;
        const form = findMatchingForm(html, '/dl/go');
        expect(form).toEqual({ action: '/dl/go', method: 'POST', fields: { id: '42' } });

        const dlHtml = `<a class="btn-download" href="https://s2.host.test/file/movie.mkv">Download</a>`;
        expect(extractDirectFileUrlFromHtml(dlHtml, 'https://host.test/42', {})).toBe(
            'https://s2.host.test/file/movie.mkv',
        );
    });

    test('jd_folder_spec extracts deduplicated folder items', () => {
        const html = `<a href="https://host.test/v/1">Ep1</a><a href="https://host.test/v/2">Ep2</a>`;
        const items = extractFolderItemsFromHtml(html, 'https://folder.test/album', 'folder.test', {
            usesHttpLinks: true,
        });
        expect(items.map((i) => i.url)).toEqual(['https://host.test/v/1', 'https://host.test/v/2']);
    });

    test('jd_redirector_spec extracts meta refresh and atob target', () => {
        const b64 = Buffer.from('https://target.example/v/abc', 'utf8').toString('base64');
        const html = `<script>var u = atob("${b64}");</script>`;
        const items = extractRedirectTargetsFromHtml(html, 'https://short.test/x', 'short.test', {});
        expect(items.map((i) => i.url)).toEqual(['https://target.example/v/abc']);
    });
});

describe('Waves 5-8 bespoke multi-domain hosters & cloud crawlers', () => {
    test('CtDiskCom, LinkboxTo, MyzukaClub parsers', () => {
        expect(extractCtFileId('https://ctfile.com/f/12345-67890?p=9999')).toEqual({
            fid: '12345-67890',
            passcode: '9999',
        });
        expect(extractLinkboxItemId('https://www.linkbox.to/file/abc123XYZ')).toBe('abc123XYZ');
        expect(parseMyzukaAudioUrl(`<a data-url="/Song/Play/98765">Play</a>`, 'https://myzuka.club/Song/98765')).toBe(
            'https://myzuka.club/Song/Play/98765',
        );
    });

    test('Cloud folder crawlers: GoogleDrive, YandexDisk, PCloud, Kemono, Lixstream, FEmbed, 1fichier, Invidious', () => {
        const gdHtml = `<div data-id="1AbCdEfGhIjKlMnOpQrStUvWxYz"><span data-tooltip="Video.mp4"></span></div>`;
        expect(parseGDriveFolderHtml(gdHtml)).toEqual([
            { url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view', name: 'Video.mp4' },
        ]);

        const yd = parseYandexFolderPayload({
            name: 'Season 1',
            type: 'dir',
            _embedded: { items: [{ name: 'ep1.mp4', type: 'file', file: 'https://dl.yandex.net/ep1.mp4' }] },
        });
        expect(yd.items.length).toBe(1);

        const pcFiles = flattenPCloudFiles({
            name: 'Root',
            isfolder: true,
            contents: [{ name: 'Sub', isfolder: true, contents: [{ name: 'clip.mp4', isfolder: false, fileid: 77 }] }],
        });
        expect(pcFiles).toEqual([{ fileid: 77, name: 'clip.mp4' }]);

        const kemono = extractKemonoMediaItems(
            [{ title: 'Post', file: { name: 'clip.mp4', path: '/aa/bb/clip.mp4' } }],
            'https://kemono.su',
            'https://kemono.su/patreon/user/1',
        );
        expect(required(kemono[0]).url).toBe('https://kemono.su/data/aa/bb/clip.mp4');

        const lix = parseLixstreamFolderResponse(
            { suid: 'u1', files: [{ id: 'f1', display_name: 'a.mp4.m3u8' }] },
            'https://videy.tv',
        );
        expect(lix).toEqual([{ url: 'https://videy.tv/s/u1/f1', name: 'a.mp4' }]);

        const fembed = parseFEmbedApiResponse({
            success: true,
            data: [
                { file: 'https://cdn.test/480.mp4', label: '480p' },
                { file: 'https://cdn.test/1080.mp4', label: '1080p' },
            ],
        });
        expect(required(fembed[0]).url).toBe('https://cdn.test/1080.mp4');

        expect(parseOneFichierFolderHtml(`<a href="https://1fichier.com/?abcdefghij12">Movie.mkv</a>`)).toEqual([
            { url: 'https://1fichier.com/?abcdefghij12', name: 'Movie.mkv' },
        ]);

        expect(rewriteInvidiousToYoutube('https://yewtu.be/watch?v=dQw4w9WgXcQ')).toBe(
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        );
    });
});
