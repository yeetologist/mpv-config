import { expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLua, luaErrors } from '../lib/lua_checks.ts';

function errors(source: string) {
    return luaErrors('test.lua', source);
}

test('reject undefined reads and writes, including initializer and computed key expressions', () => {
    expect(errors('local x = x\nleaked = { x = x, [missing] = true }')).toEqual([
        'test.lua:1:11: undefined global x',
        'test.lua:2:20: undefined global missing',
        'test.lua:2:1: undefined global leaked',
    ]);
});

test('track unused and write-only locals, parameters, loop variables and shadowing', () => {
    expect(
        errors(`local a, b
a = 5
local function run(arg)
    for index, value in ipairs({}) do
        local b = value
        print(b)
    end
end
run()`).map((message) => message.split(': ').at(-1)),
    ).toEqual(['unused variable a', 'unused variable b', 'unused variable arg', 'unused variable index']);
});

test('respect recursive bindings, closures, method receivers, loops and repeat scope', () => {
    expect(
        errors(`local t = {}
function t:method()
    local function loop(n)
        if n > 0 then return loop(n - 1) end
        return self
    end
    for _, value in pairs(self) do
        repeat local done = loop(value) until done
    end
end
function first() return second() end
function second() return t end`),
    ).toEqual([]);
    expect(errors('if true then local x = 1 print(x) end print(x)')).toEqual([
        expect.stringContaining('undefined global x'),
    ]);
});

test('validate direct, aliased and optional mpv modules and calls', () => {
    const findings = errors(`local player = require 'mp'
local ok, input = pcall(require, "mp.input")
if ok then input.bad{} end
player["wrong"]()
mp.msg.inof "text"
local getter = mp.get_property
getter()
mp:command("quit")
mp.script_name()
local u
u = require('mp.utils')
u.typo()`);
    expect(findings).toHaveLength(7);
    for (const name of [
        'mp.input.bad',
        'mp.wrong',
        'mp.msg.inof',
        'mp.get_property',
        'mp.command',
        'mp.script_name',
        'mp.utils.typo',
    ]) {
        expect(findings).toContainEqual(expect.stringContaining(name));
    }
});

test('allow legacy APIs, multi-result arguments and local names shadowing mpv', () => {
    expect(
        errors(`local utils = require 'mp.utils'
if utils.shared_script_property_set then utils.shared_script_property_set('key', 'value') end
if jit then print(jit.os) end
local function set(...) mp.set_property(...) end
set('name', 'value')
mp.set_property(string.match('a:b', '(.*):(.*)'))
local mp = {}
function mp:custom() return self end
mp:custom()`),
    ).toEqual([]);
});

test('scan both Lua trees recursively, report syntax errors and fail on findings', () => {
    const root = mkdtempSync(join(tmpdir(), 'lua-check-'));
    const log = spyOn(console, 'error').mockImplementation(() => {});
    try {
        mkdirSync(join(root, 'scripts', 'nested'), { recursive: true });
        mkdirSync(join(root, 'script-modules'));
        writeFileSync(join(root, 'scripts', 'nested', 'main.lua'), 'local =');
        writeFileSync(join(root, 'script-modules', 'lib.lua'), 'mp.typo()');
        expect(checkLua(root)).toBe(1);
        expect(log).toHaveBeenCalledTimes(2);
        writeFileSync(join(root, 'scripts', 'nested', 'main.lua'), 'mp.command("quit")');
        writeFileSync(join(root, 'script-modules', 'lib.lua'), 'return {}');
        expect(checkLua(root)).toBe(0);
    } finally {
        log.mockRestore();
        rmSync(root, { recursive: true, force: true });
    }
});

test('require must resolve to a module while pcall can probe optional dependencies', () => {
    const root = mkdtempSync(join(tmpdir(), 'lua-module-check-'));
    try {
        expect(luaErrors('scripts/test.lua', "require 'missing'", root)).toContainEqual(
            expect.stringContaining('missing Lua module missing'),
        );
        expect(luaErrors('scripts/test.lua', "pcall(require, 'optional')", root)).toEqual([]);
        mkdirSync(join(root, 'script-modules'));
        writeFileSync(join(root, 'script-modules', 'demo.lua'), 'return {}');
        expect(luaErrors('scripts/test.lua', "require 'demo'", root)).toEqual([]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
