import { expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkResolvers } from '../lib/resolver_checks.ts';

const main = readFileSync(join(import.meta.dir, '../resolver_main.ts'), 'utf8');
const legacy = `
import { runWithDeadline } from '../lib/deadline.ts';
export async function resolve(url: string) { return { success: true, url }; }
export async function cli(url: string) { return runWithDeadline(() => resolve(url), 30, 'Demo'); }
if (import.meta.main) await cli('example');
`;
const catalog = {
    hosters: {
        Demo: {
            id: 'Demo',
            kind: 'hoster',
            implemented: true,
            engine: 'standalone',
            modulePath: 'plugins/hosters/Demo.ts',
        },
    },
    decrypters: { Folder: { id: 'Folder', kind: 'decrypter', implemented: true, engine: 'folders' } },
    domainToHoster: { 'demo.test': 'Demo' },
    domainToDecrypter: { 'folder.test': 'Folder' },
};
const lua = `
local RESOLVER_MAIN = '~~/helpers/resolver_main.ts'
call_helper('jd', 'Builtin', path)
call_helper('jd', jd_plugin_id, path)
call_helper('jd-crawl', jd_crawler_id, path)
`;
const registry = `
M.HOST_MAP = { ['demo.test'] = 'Demo' }
M.FOLDER_HOST_MAP = { ['folder.test'] = 'Folder' }
`;
const files = {
    'helpers/resolver_main.ts': main,
    'helpers/generated/jd_catalog.json': JSON.stringify(catalog),
    'helpers/lib/env.ts': '',
    'helpers/lib/schema.ts': '',
    'helpers/lib/deadline.ts': '',
    'helpers/lib/chain.ts': '',
    'helpers/lib/cyberfile_proxy.ts': '',
    'helpers/lib/stream_proxy.ts': '',
    'helpers/plugins/hosters/PpvSt.ts': 'export function resolve() {}',
    'helpers/plugins/hosters/TimStreams.ts': 'export function resolve() {}',
    'helpers/plugins/hosters/AllDebridCom.ts': 'export function resolve() {}',
    'helpers/plugins/hosters/RealDebridCom.ts': 'export function resolve() {}',
    'helpers/plugins/hosters/Builtin.ts': 'export function resolve() {}',
    'helpers/plugins/hosters/Demo.ts': "export { resolve } from './Builtin.ts';",
    'helpers/plugins/decrypters/Standalone.ts': 'export function crawl() {}',
    'helpers/engines/folders.ts': 'export function crawl() {}',
    'helpers/resolvers/demo.ts': legacy,
    'helpers/test_links.ts': "const PLUGIN_ARGS = { demo: ['jd', 'Builtin'] } satisfies Record<string, string[]>;",
    'scripts/resolvers.lua': lua,
    'script-modules/jd_registry.lua': registry,
};

function check(changes: Partial<typeof files> = {}) {
    const root = mkdtempSync(join(tmpdir(), 'mpv-resolver-check-'));
    const log = spyOn(console, 'error').mockImplementation(() => {});
    try {
        for (const [path, source] of Object.entries({ ...files, ...changes })) {
            const file = join(root, path);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, source);
        }
        const result = checkResolvers(root);
        return { result, error: log.mock.calls.flat().join(' ') };
    } finally {
        log.mockRestore();
        rmSync(root, { recursive: true, force: true });
    }
}

test('JD catalog, engine, re-export, direct plugin and legacy CLI registrations', () => {
    expect(check()).toEqual({ result: 0, error: '' });
});

const cases: [string, Partial<typeof files>, string][] = [
    [
        'compound CLI guard bypass',
        {
            'helpers/plugins/hosters/Builtin.ts':
                'export function resolve() {} if (import.meta.main && process.argv[2]) await resolve()',
        },
        'direct CLI',
    ],
    [
        'direct CLI deadline bypass',
        { 'helpers/plugins/hosters/Builtin.ts': 'export function resolve() {} if (import.meta.main) await resolve()' },
        'direct CLI',
    ],
    [
        'unwrapped hoster',
        { 'helpers/resolver_main.ts': main.replace('() => resolveJdHoster', 'resolveJdHoster') },
        'resolveJdHoster',
    ],
    ['missing crawler deadline', { 'helpers/resolver_main.ts': main.replace('?? 40', '?? 0') }, 'resolveJdDecrypter'],
    [
        'wrong deadline import',
        { 'helpers/resolver_main.ts': main.replace('./lib/deadline.ts', './lib/env.ts') },
        'runWithDeadline',
    ],
    [
        'missing lazy module',
        { 'helpers/resolver_main.ts': main.replace('./lib/stream_proxy.ts', './lib/missing.ts') },
        'missing.ts',
    ],
    [
        'legacy deadline bypass',
        {
            'helpers/resolvers/demo.ts': legacy.replace(
                "runWithDeadline(() => resolve(url), 30, 'Demo')",
                'resolve(url)',
            ),
        },
        'runWithDeadline',
    ],
    [
        'invalid override',
        { 'helpers/plugins/hosters/Builtin.ts': 'export function resolve() {} export const deadlineSec = -1;' },
        'deadlineSec',
    ],
    ['missing plugin export', { 'helpers/plugins/hosters/Demo.ts': 'export function crawl() {}' }, 'missing resolve'],
    ['wrong engine kind', { 'helpers/engines/folders.ts': 'export function resolve() {}' }, 'missing crawl'],
    [
        'invalid catalog module',
        { 'helpers/generated/jd_catalog.json': JSON.stringify(catalog).replace('Demo.ts', 'Builtin.ts') },
        'registration',
    ],
    ['stale registry', { 'script-modules/jd_registry.lua': registry.replace('demo.test', 'unknown.test') }, 'HOST_MAP'],
    ['wrong Lua plugin kind', { 'scripts/resolvers.lua': lua.replace('Builtin', 'Folder') }, 'call_helper'],
    ['unknown Lua command', { 'scripts/resolvers.lua': lua.replace("'jd'", "'demo'") }, 'call_helper'],
    ['unregistered legacy CLI', { 'helpers/test_links.ts': 'const PLUGIN_ARGS = {}' }, 'missing JD registration'],
];
for (const [name, changes, message] of cases) {
    test(`rejects ${name}`, () => {
        expect(check(changes)).toEqual({ result: 1, error: expect.stringContaining(message) });
    });
}
