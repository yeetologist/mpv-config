import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BROAD_PATH_GUARDS, isReservedDomain, isValidDomain } from '../jd_catalog_builder.ts';
import { loadCatalog } from '../lib/chain.ts';
import { clearCookieCache, domainMatchesCookie, loadCookiesForHost, parseNetscapeCookies } from '../lib/cookies.ts';
import { CookieJar } from '../lib/http.ts';
import { writePlaylistFile } from '../lib/playlist.ts';
import { required } from '../lib/required.ts';
import {
    decodeHexEscapes,
    decodeUnicodeEscapes,
    decryptKvsUrl,
    unpackAllPackers,
    unpackPacker,
} from '../lib/unpack.ts';

const MPV_DIR = dirname(dirname(dirname(import.meta.path)));

describe('jd_registry & catalog integrity', () => {
    test('catalog exists and every implemented entry maps to an existing file on disk', () => {
        const catalog = loadCatalog();
        const all = [...Object.values(catalog.hosters), ...Object.values(catalog.decrypters)];
        expect(all.length).toBeGreaterThan(1000);

        for (const entry of all) {
            if (!entry.implemented) continue;
            if (entry.engine === 'standalone') {
                expect(entry.modulePath).toBeTruthy();
                if (entry.modulePath) {
                    expect(existsSync(join(MPV_DIR, 'helpers', entry.modulePath))).toBe(true);
                }
            } else {
                expect(existsSync(join(MPV_DIR, 'helpers', 'engines', `${entry.engine}.ts`))).toBe(true);
            }
        }
    });

    test('jd_registry.lua never shadows Pixeldrain or any existing 15 resolver domains', () => {
        const luaPath = join(MPV_DIR, 'script-modules', 'jd_registry.lua');
        expect(existsSync(luaPath)).toBe(true);
        const lua = readFileSync(luaPath, 'utf8');
        const matches = Array.from(lua.matchAll(/\["([^"]+)"\]\s*=\s*"([^"]+)"/g));

        for (const match of matches) {
            const domain = required(match[1]);
            if (domain in BROAD_PATH_GUARDS) continue;
            expect(isReservedDomain(domain)).toBe(false);
            expect(domain).not.toContain('pixeldrain');
            expect(domain).not.toContain('pixeldra.in');
        }
    });

    test('broad domains have explicit path guards', () => {
        for (const broad of ['amazon.com', 'workers.dev', 'drive.google.com', 'docs.google.com', 'box.com', 'ok.ru']) {
            expect(BROAD_PATH_GUARDS[broad]).toBeTruthy();
        }
    });

    test('domain validation rejects invalid tokens', () => {
        expect(isValidDomain('example.com')).toBe(true);
        expect(isValidDomain('sub.example.co.uk')).toBe(true);
        expect(isValidDomain('DirectHTTP')).toBe(false);
        expect(isValidDomain('95.215.205.103')).toBe(false);
        expect(isValidDomain('http links')).toBe(false);
    });
});

describe('cookies.ts', () => {
    test('parses Netscape cookies.txt and loads matching non-expired host cookies', () => {
        const future = Math.floor(Date.now() / 1000) + 3600;
        const past = Math.floor(Date.now() / 1000) - 3600;
        const sample = [
            '# Netscape HTTP Cookie File',
            `.example.com\tTRUE\t/\tTRUE\t${future}\tsession\tabc123`,
            `#HttpOnly_sub.example.com\tFALSE\t/\tFALSE\t0\ttoken\txyz`,
            `.example.com\tTRUE\t/\tFALSE\t${past}\told\texpired`,
            `other.org\tFALSE\t/\tFALSE\t${future}\tother\t1`,
        ].join('\n');

        const parsed = parseNetscapeCookies(sample);
        expect(parsed.length).toBe(4);
        expect(domainMatchesCookie('www.example.com', '.example.com')).toBe(true);
        expect(domainMatchesCookie('sub.example.com', '.example.com')).toBe(true);
        expect(domainMatchesCookie('other.org', '.example.com')).toBe(false);

        const tmpPath = join(tmpdir(), `mpv_test_cookies_${Date.now()}.txt`);
        writeFileSync(tmpPath, sample, 'utf8');
        try {
            clearCookieCache();
            const jar = new CookieJar();
            const loaded = loadCookiesForHost('sub.example.com', jar, tmpPath);
            expect(loaded).toBe(2);
            expect(jar.get('session')).toBe('abc123');
            expect(jar.get('token')).toBe('xyz');
            expect(jar.get('old')).toBeUndefined();
        } finally {
            clearCookieCache();
            unlinkSync(tmpPath);
        }
    });
});

describe('unpack.ts', () => {
    test('unpacks Dean Edwards p,a,c,k,e,d block', () => {
        const packed = `eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('0.1="2://3.4/5.6";',7,7,'player|src|https|cdn|test|video|m3u8'.split('|'),0,{}))`;
        expect(unpackPacker(packed)).toBe('player.src="https://cdn.test/video.m3u8";');
        expect(unpackAllPackers(packed).length).toBe(1);
    });

    test('decodes hex and unicode escapes', () => {
        expect(decodeHexEscapes('\\x68\\x74\\x74\\x70')).toBe('http');
        expect(decodeUnicodeEscapes('\\u0068\\u0074\\u0074\\u0070')).toBe('http');
    });

    test('decryptKvsUrl leaves non-function URLs untouched and decrypts function/0/ URLs deterministically', () => {
        expect(decryptKvsUrl('https://cdn.example.com/v.mp4', '$123456789012345')).toBe(
            'https://cdn.example.com/v.mp4',
        );
        const crypted = 'function/0/https://example.com/get_file/1/0123456789abcdef0123456789abcdef9999/1000/1000.mp4/';
        const decrypted = decryptKvsUrl(crypted, '$541289012345678');
        expect(decrypted.startsWith('https://example.com/get_file/1/')).toBe(true);
        expect(decrypted.endsWith('/1000/1000.mp4/')).toBe(true);
        expect(decrypted).not.toContain('function/0/');
    });
});

describe('playlist.ts', () => {
    test('writes valid #EXTM3U temp playlist', () => {
        const p = writePlaylistFile('Test Album', [
            { url: 'https://host1.example/v/1', name: 'Mirror 1' },
            { url: 'https://host2.example/v/2', name: 'Mirror 2' },
        ]);
        try {
            const content = readFileSync(p, 'utf8');
            expect(content).toContain('#EXTM3U');
            expect(content).toContain('#EXTINF:-1,Mirror 1');
            expect(content).toContain('https://host1.example/v/1');
            expect(content).toContain('https://host2.example/v/2');
        } finally {
            unlinkSync(p);
        }
    });
});
