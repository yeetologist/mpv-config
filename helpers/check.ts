import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { auditCoverage } from './jd_catalog_builder.ts';
import { checkLua } from './lib/lua_checks.ts';
import { writeLuaConfig } from './lib/lua_types.ts';
import { required } from './lib/required.ts';
import { checkResolvers } from './lib/resolver_checks.ts';
import { checkComments, checkJsonBoundaries } from './lib/source_checks.ts';
import { checkPolicy } from './lib/verification_policy.ts';

const root = resolve(import.meta.dir, '..');
const usage = 'bun run check [--comments-only | --quick | --live | --jd | --all] [--keep-going]';

export function inputErrors(source: string): string[] {
    const seen = new Map<string, number>();
    const errors: string[] = [];
    for (const [i, line] of source.split('\n').entries()) {
        const key = line.trim().split(/\s+/, 1)[0];
        if (!key || key.startsWith('#')) continue;
        const first = seen.get(key);
        if (first) errors.push(`input.conf:${i + 1}: duplicate key ${key} (first bound on line ${first})`);
        else seen.set(key, i + 1);
    }
    return errors;
}

export function luaErrors(file: string, source: string, modules: Set<string>): string[] {
    const errors: string[] = [];
    if (/-resolver\.lua$/i.test(file)) errors.push(`${file}: register resolvers in scripts/resolvers.lua`);
    const code = source.replace(/--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (token) =>
        token.startsWith('--') ? token.replace(/[^\n]/g, ' ') : token,
    );
    const line = (index: number) => `${file}:${code.slice(0, index).split('\n').length}`;
    const binding =
        /\bmp\.add_(forced_)?key_binding\s*\(\s*("(?:\\.|[^"\\])+"|'(?:\\.|[^'\\])+')\s*,\s*(?:["']([\w-]+))?/g;
    for (const match of code.matchAll(binding)) {
        if (file === 'SimpleHistory.lua' && match[1] && /^(recent-|search_string_)/.test(match[3] ?? '')) continue;
        errors.push(`${line(match.index)}: bind ${match[2]} in input.conf and use nil in Lua`);
    }
    const path = code.search(
        /package\.path\s*=\s*mp\.command_native\s*\(\s*\{\s*["']expand-path["']\s*,\s*["']~~\/script-modules\/\?\.lua;?["']/,
    );
    for (const match of code.matchAll(/\brequire\s*[(,]?\s*["']([\w-]+)["']/g)) {
        if (modules.has(required(match[1])) && (path < 0 || path > match.index)) {
            errors.push(
                `${line(match.index)}: prepend ~~/script-modules/?.lua to package.path before loading ${match[1]}`,
            );
        }
    }
    return errors;
}

function invariants(): number {
    const errors = inputErrors(readFileSync(join(root, 'input.conf'), 'utf8'));
    const modules = new Set(
        readdirSync(join(root, 'script-modules'))
            .filter((f) => f.endsWith('.lua'))
            .map((f) => f.slice(0, -4)),
    );
    const dir = join(root, 'scripts');
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
        if (file.endsWith('.lua')) errors.push(...luaErrors(file, readFileSync(join(dir, file), 'utf8'), modules));
    }
    for (const error of errors) console.error(error);
    return errors.length ? 1 : 0;
}

function run(...args: string[]): number {
    const result = Bun.spawnSync(args, { cwd: root, stdout: 'inherit', stderr: 'inherit' });
    return result.signalCode ? 1 : result.exitCode;
}

function bun(...args: string[]): number {
    return run(process.execPath, ...args);
}

function checkLuaLS(): number {
    const logs = mkdtempSync(join(tmpdir(), 'mpv-luals-'));
    try {
        return run(
            'lua-language-server',
            `--check=${root}`,
            '--checklevel=Warning',
            `--configpath=${writeLuaConfig(root, logs)}`,
            `--logpath=${logs}`,
        );
    } finally {
        rmSync(logs, { recursive: true, force: true });
    }
}

function smoke(): number {
    const result = Bun.spawnSync(
        [
            'mpv',
            `--config-dir=${root}`,
            '--keep-open=no',
            '--idle=no',
            '--vo=null',
            '--ao=null',
            '--length=0.05',
            '--msg-level=all=error',
            'av://lavfi:color=c=black:s=16x16:d=0.05',
        ],
        { cwd: root, timeout: 15000 },
    );
    const output = result.stdout.toString() + result.stderr.toString();
    const errors = smokeErrors(output, process.platform);
    if (errors !== output.trim()) console.warn('Ignoring unsupported Windows D3D11 output during null playback.');
    if (errors) console.error(errors);
    if (result.signalCode) console.error(`mpv stopped by ${result.signalCode} (15s timeout)`);
    return result.exitCode || (errors || result.signalCode ? 1 : 0);
}

export function smokeErrors(output: string, platform: NodeJS.Platform): string {
    if (platform === 'win32') return output.trim();
    const d3d11 =
        /^Option gpu-api: 'd3d11' isn't supported\.\r?\nError parsing option gpu-api \(option parameter could not be parsed\)\r?\n.*mpv\.conf:\d+: setting option gpu-api='d3d11' failed\.$/gm;
    return output.replace(d3d11, '').trim();
}

type Stage = [string, () => number];

export function runStages(stages: Stage[], keepGoing: boolean): number {
    let status = 0;
    for (const [name, run] of stages) {
        const start = performance.now();
        console.log(`\n> ${name}`);
        let code = 1;
        try {
            code = run();
        } catch (error) {
            console.error(error instanceof Error ? error.message : error);
        }
        console.log(`${code ? 'FAIL' : 'PASS'} ${name} (${((performance.now() - start) / 1000).toFixed(2)}s)`);
        status ||= code;
        if (status && !keepGoing) break;
    }
    if (!status) console.log('All checks passed.');
    return status;
}

function main(args: string[]): number {
    if (args.includes('--help')) {
        console.log(usage);
        return 0;
    }
    if (args.length === 1 && args[0] === '--comments-only')
        return runStages([['Source comments', () => checkComments(root)]], false);
    const modes = args.filter((a) => a !== '--keep-going');
    const mode = modes[0] ?? '';
    if (modes.length > 1 || !['', '--quick', '--live', '--jd', '--all'].includes(mode)) {
        console.error(usage);
        return 2;
    }
    const tools = ['biome', 'tsc', 'stylua', 'selene', 'lua-language-server'];
    if (mode !== '--quick') tools.push('mpv');
    const stages: Stage[] = [
        [
            'Required tools',
            () => {
                const missing = tools.filter((tool) => !Bun.which(tool));
                if (missing.length)
                    console.error(
                        `Missing ${missing.join(', ')}. Run bun install and put the external tools listed in README.md on PATH.`,
                    );
                return missing.length ? 1 : 0;
            },
        ],
        ['Verification policy', () => checkPolicy(root)],
        ['Source comments', () => checkComments(root)],
        ['JSON validation', () => checkJsonBoundaries(root)],
        ['Repository invariants', invariants],
        ['Lua static analysis', () => checkLua(root)],
        ['StyLua', () => run('stylua', '--verify', '--check', 'scripts', 'script-modules')],
        ['Selene', () => run('selene', 'scripts', 'script-modules')],
        ['LuaLS', checkLuaLS],
        ['Resolver registrations and deadlines', () => checkResolvers(root)],
        ['Biome', () => bun('run', 'lint')],
        ['TypeScript (tsc --noEmit)', () => bun('run', 'typecheck')],
    ];
    if (mode !== '--quick') stages.push(['Bun tests', () => bun('test', 'helpers/tests/')], ['Headless mpv', smoke]);
    if (mode === '--jd' || mode === '--all')
        stages.push(
            [
                'JDownloader coverage',
                () => {
                    const audit = auditCoverage(root);
                    console.log(`${audit.eligible_implemented}/${audit.eligible_total} eligible plugins implemented`);
                    return audit.eligible_total && audit.eligible_remaining === 0 ? 0 : 1;
                },
            ],
            ['JDownloader drift', () => bun('helpers/jd_sync.ts', '--mpv', root, '--check')],
        );
    if (mode === '--live' || mode === '--all')
        stages.push([
            'Live links',
            () => {
                if (!existsSync(join(root, 'testing_links.txt')))
                    throw new Error('Create a private testing_links.txt with one supported URL per line.');
                return bun('run', 'test:links');
            },
        ]);
    return runStages(stages, args.includes('--keep-going'));
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
