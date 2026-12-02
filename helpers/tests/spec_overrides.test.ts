import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applySpecOverrides, runSpecRegexes } from '../lib/spec_loader.ts';

test('spec regex captures that are not URL-shaped are dropped', () => {
    const html = '<h1 class="t">My Video Title</h1><i>uploader42</i><a href="/v/1.mp4">x</a><b>clips/2.mp4</b>';
    const urls = runSpecRegexes(
        html,
        ['class="t">([^<]+)', '<i>([^<]+)', 'href="([^"]+)', '<b>([^<]+)'],
        'https://s.example/p/',
    );
    expect(urls).toEqual(['https://s.example/v/1.mp4', 'https://s.example/p/clips/2.mp4']);
});

test('spec overrides replace fields per key and add new keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ovr-'));
    writeFileSync(
        join(dir, 'a.json'),
        JSON.stringify({ 'hoster:A': { regexes: ['new'], _jd: 'hoster/A.java:1-2' }, 'hoster:B': { isAudio: true } }),
    );
    const specs: Record<string, object> = { 'hoster:A': { regexes: ['old'], jsonKeys: ['src'] } };
    applySpecOverrides(specs, dir);
    expect(specs['hoster:A']).toEqual({ regexes: ['new'], jsonKeys: ['src'], _jd: 'hoster/A.java:1-2' });
    expect(specs['hoster:B']).toEqual({ isAudio: true });
});
