import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applySpecOverrides } from '../lib/spec_loader.ts';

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
