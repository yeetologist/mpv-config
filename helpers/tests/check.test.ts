import { expect, spyOn, test } from 'bun:test';
import { inputErrors, luaErrors, runStages, smokeErrors } from '../check.ts';

const modules = new Set(['jd_registry']);

test('duplicate bindings preserve case and identify both lines', () => {
    expect(inputErrors('a pause\r\nA quit\n # a ignore\n  a  ignore')).toEqual([
        'input.conf:4: duplicate key a (first bound on line 1)',
    ]);
});

test('reject split resolvers and literal Lua bindings, ignoring comments and unbound keys', () => {
    const source = `-- mp.add_key_binding('x', 'ignore', fn)
--[[mp.add_forced_key_binding("y", "ignore", fn)]]
mp.add_key_binding(nil, 'ok', fn)
mp.add_key_binding('x', 'bad', fn)
mp.add_forced_key_binding("z", "bad", fn)`;
    const errors = luaErrors('site-resolver.lua', source, modules);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain('resolvers.lua');
    expect(errors[1]).toContain(':4:');
    expect(errors[2]).toContain(':5:');
});

test('only scoped SimpleHistory inputs are exempt', () => {
    const source = `mp.add_forced_key_binding('1', 'recent-1', fn)
mp.add_forced_key_binding('x', 'global', fn)`;
    expect(luaErrors('SimpleHistory.lua', source, modules)).toHaveLength(1);
    expect(luaErrors('other.lua', source, modules)).toHaveLength(2);
});

test('module path must precede local imports, including protected requires', () => {
    const path =
        'package.path = mp.command_native({"expand-path", "~~/script-modules/?.lua"}) .. ";" .. package.path\n';
    const imports = "require 'mp.utils'\nrequire('jd_registry')\npcall(require, 'jd_registry')\n";
    expect(luaErrors('sample.lua', imports + path, modules)).toHaveLength(2);
    expect(luaErrors('sample.lua', path + imports, modules)).toEqual([]);
});

test('stop at first failure unless collecting failures, retaining the first exit code', () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
        let calls = 0;
        for (const keepGoing of [false, true]) {
            const result = runStages(
                [
                    ['first', () => 7],
                    ['second', () => ++calls],
                ],
                keepGoing,
            );
            expect(result).toBe(7);
            expect(calls).toBe(keepGoing ? 1 : 0);
        }
    } finally {
        log.mockRestore();
    }
});

test('only the unsupported D3D11 diagnostic is tolerated outside Windows', () => {
    const output = `Option gpu-api: 'd3d11' isn't supported.
Error parsing option gpu-api (option parameter could not be parsed)
/tmp/mpv.conf:13: setting option gpu-api='d3d11' failed.`;
    expect(smokeErrors(output, 'win32')).toBe(output);
    expect(smokeErrors(output, 'linux')).toBe('');
    expect(smokeErrors(`${output}\nLua error`, 'linux')).toBe('Lua error');
});
