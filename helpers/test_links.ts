import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as schema from './lib/schema.ts';

const MPV_DIR = dirname(dirname(import.meta.path));
const RESOLVER_MAIN = join(MPV_DIR, 'helpers', 'resolver_main.ts');
const linksFile = process.argv[2] || join(MPV_DIR, 'testing_links.txt');

function routeSite(url: string): keyof typeof PLUGIN_ARGS | null {
    const u = url.toLowerCase();
    if (/bunkr\w*\.[a-z]+\/a\//.test(u)) return 'folder';
    if (/bunkr\w*\.[a-z]+\//.test(u)) return 'bunkr';
    if (/filester\.[a-z]+\/f\//.test(u)) return 'folder';
    if (/filester\.[a-z]+\/d\//.test(u)) return 'filester';
    if (/(?:turbo\.cr|turbovid\.cr|saint2?\.[a-z]+)\/a\//.test(u)) return 'folder';
    if (/(?:turbo\.cr|turbovid\.cr|saint2?\.[a-z]+)\//.test(u)) return 'turbocr';
    if (/fileditchalbums\.st\//.test(u)) return 'folder';
    if (/fileditch/.test(u)) return 'fileditch';
    if (/pixeldrain/.test(u)) return 'folder';
    if (/cyberfile\.(?:me|su)\/(?:folder|shared)\//.test(u)) return 'folder';
    if (/cyberfile\.(?:me|su)\//.test(u)) return 'cyberfile';
    if (/mega\.(?:nz|co\.nz)\//.test(u)) return 'folder';
    if (/cyberdrop\.(?:cr|me|to|cc|ch)\/(?:e|f)\//.test(u)) return 'cyberdrop';
    if (/gofile\.io\//.test(u)) return 'folder';
    if (/ppv\.(?:st|tj|rw|ms|bi|ug)|ppvs\.pk|taifood-blog\.asia/.test(u)) return 'ppv';
    return null;
}

const PLUGIN_ARGS = {
    alldebrid: ['jd', 'AllDebridCom'],
    bunkr: ['jd', 'Bunkr'],
    cyberdrop: ['jd', 'CyberdropMe'],
    cyberfile: ['jd', 'CyberfileSu'],
    dood: ['jd', 'DoodstreamCom'],
    fileditch: ['jd', 'FileDitchCom'],
    filester: ['jd', 'FilesterMe'],
    gofile: ['jd', 'GofileIo'],
    lulustream: ['jd', 'LulustreamCom'],
    mydaddy: ['jd', 'MydaddyCc'],
    ppv: ['jd', 'PpvSt'],
    timstreams: ['jd', 'TimStreams'],
    turbocr: ['jd', 'SaintTo'],
    folder: ['jd-crawl', 'BuiltinFolder'],
} satisfies Record<string, [string, string]>;

const urls = readFileSync(linksFile, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

let passed = 0;
let failed = 0;

for (const url of urls) {
    const site = routeSite(url);
    if (!site) {
        console.log(`SKIP  [unknown] ${url}`);
        continue;
    }
    const t0 = Date.now();
    const res = spawnSync(process.execPath, [RESOLVER_MAIN, ...PLUGIN_ARGS[site], url], {
        encoding: 'utf8',
        timeout: 90_000,
    });
    const ms = Date.now() - t0;
    const out = (res.stdout || '').trim().split(/\r?\n/).pop() || '';
    interface TestResult {
        success?: boolean;
        url?: string;
        count?: number;
        error?: string;
    }
    let parsed: TestResult | null = null;
    try {
        parsed = schema.read(
            schema.parse(out),
            schema.object({
                success: schema.optional(schema.boolean),
                url: schema.optional(schema.text),
                count: schema.optional(schema.number),
                error: schema.optional(schema.text),
            }),
        );
    } catch {}
    if (parsed?.success) {
        passed++;
        const detail = parsed.count !== undefined ? `${parsed.count} items` : String(parsed.url || '').slice(0, 60);
        console.log(`PASS  [${site}] (${ms}ms) ${url} -> ${detail}`);
    } else {
        failed++;
        const errText = (parsed !== null ? parsed.error : undefined) || out || res.stderr?.trim() || 'no output';
        console.log(`FAIL  [${site}] (${ms}ms) ${url} -> ${errText}`);
    }
}

console.log(`\nSummary: ${passed} passed, ${failed} failed (total ${passed + failed})`);
if (passed + failed === 0) console.error('No supported links found.');
process.exit(failed > 0 || passed === 0 ? 1 : 0);
