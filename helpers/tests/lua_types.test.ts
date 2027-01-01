import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeLuaConfig } from '../lib/lua_types.ts';
import * as schema from '../lib/schema.ts';

const root = join(import.meta.dir, '../..');

test('LuaLS checks mpv globals, module aliases, return values and callback types', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mpv-lua-types-'));
    try {
        const workspace = join(dir, 'source');
        mkdirSync(workspace);
        const config = writeLuaConfig(root, dir);
        writeFileSync(
            join(workspace, 'bad.lua'),
            `local player = require("mp")
local utils = require("mp.utils")
mp.nonexistent_api()
player.set_property_number("volume", "loud")
utils.join_path(12, "file")
mp.add_timeout(1, false)
local timer = mp.add_timeout(1, function() end)
timer:nonexistent_method()
local path = player.get_property("path")
print(path:upper())
`,
        );
        const report = join(dir, 'report.json');
        const result = Bun.spawnSync([
            'lua-language-server',
            `--check=${workspace}`,
            `--configpath=${config}`,
            `--logpath=${dir}`,
            '--checklevel=Warning',
            '--check_format=json',
            `--check_out_path=${report}`,
        ]);
        const output = schema.read(
            schema.parse(readFileSync(report, 'utf8')),
            schema.dictionary(
                schema.array(
                    schema.object({
                        code: schema.text,
                        range: schema.object({ start: schema.object({ line: schema.number }) }),
                    }),
                ),
            ),
        );
        const findings = Object.values(output)
            .flat()
            .map((d) => [d.range.start.line + 1, d.code]);
        expect(result.exitCode).toBe(1);
        for (const [line, code] of [
            [3, 'undefined-field'],
            [4, 'param-type-mismatch'],
            [5, 'param-type-mismatch'],
            [6, 'param-type-mismatch'],
            [8, 'undefined-field'],
            [10, 'need-check-nil'],
        ] as const) {
            expect(findings).toContainEqual([line, code]);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}, 15000);

test('Selene enforces mpv signatures and flags fabricated fields', () => {
    const result = Bun.spawnSync(['selene', '--display-style', 'Json', '--no-summary', '-'], {
        cwd: root,
        stdin: Buffer.from('mp.set_property_bool("pause", 42)\nmp.utils.join_path("config")\nmp.nonexistent_api()\n'),
    });
    expect(result.exitCode).toBe(1);
    const issues = result.stdout
        .toString()
        .trim()
        .split('\n')
        .map((line) => schema.parse(line));
    expect(issues).toHaveLength(3);
    for (const issue of issues)
        expect(issue).toMatchObject({ severity: 'Error', code: 'incorrect_standard_library_use' });
});
