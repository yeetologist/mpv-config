import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compact } from '../lib/compact.ts';
import { required } from '../lib/required.ts';
import * as schema from '../lib/schema.ts';
import { luaPolicyErrors, policyErrors } from '../lib/verification_policy.ts';

const read = (file: string): unknown => schema.parse(readFileSync(join(import.meta.dir, '../..', file), 'utf8'));
const ts = read('tsconfig.json');
const biome = read('biome.json');
const pkg = read('package.json');

test('reject suppressed Lua diagnostics and file exclusions', () => {
    const lua = schema.read(
        schema.parse(readFileSync(join(import.meta.dir, '../../.luarc.json'), 'utf8')),
        schema.dictionary(schema.unknown),
    );
    const config = (name: string) => Bun.TOML.parse(readFileSync(join(import.meta.dir, '../..', name), 'utf8'));
    const selene = config('selene.toml');
    const stylua = config('stylua.toml');
    expect(luaPolicyErrors(lua, selene, { ...stylua, syntax: 'All' })).not.toHaveLength(0);
    expect(luaPolicyErrors({ ...lua, 'type.weakNilCheck': true }, selene, stylua)).not.toHaveLength(0);
    expect(luaPolicyErrors(lua, selene, stylua)).toEqual([]);
    for (const key of ['diagnostics.disable', 'diagnostics.severity', 'workspace.ignoreDir']) {
        expect(luaPolicyErrors({ ...lua, [key]: ['unused-local'] }, selene, stylua)).not.toHaveLength(0);
    }
    expect(luaPolicyErrors(lua, { ...selene, lints: { shadowing: 'allow' } }, stylua)).not.toHaveLength(0);
});

function replace(value: unknown, key: string, override: unknown): unknown {
    return schema.parse(JSON.stringify(value, (name, input) => (name === key ? override : input)));
}

test('reject weakening compiler options or excluding source', () => {
    expect(policyErrors(ts, biome, pkg)).toEqual([]);
    for (const flag of [
        'strict',
        'noUncheckedIndexedAccess',
        'exactOptionalPropertyTypes',
        'noUnusedLocals',
        'noImplicitOverride',
        'noUncheckedSideEffectImports',
        'verbatimModuleSyntax',
        'isolatedModules',
    ]) {
        expect(policyErrors(replace(ts, flag, false), biome, pkg)).not.toHaveLength(0);
    }
    for (const flag of ['allowUnreachableCode', 'allowUnusedLabels']) {
        for (const value of [true, undefined])
            expect(policyErrors(replace(ts, flag, value), biome, pkg)).not.toHaveLength(0);
    }
    expect(policyErrors(replace(ts, 'include', []), biome, pkg)).not.toHaveLength(0);
});
test('reject downgraded lint levels, suppressed warnings and bypassed commands', () => {
    for (const rule of [
        'noExplicitAny',
        'noUndeclaredDependencies',
        'noNonNullAssertion',
        'noUnsafeTypeAssertion',
        'noUnsafeReturn',
        'noMisusedPromises',
        'noFloatingPromises',
        'useAwaitThenable',
    ]) {
        for (const level of ['warn', undefined])
            expect(policyErrors(ts, replace(biome, rule, level), pkg)).not.toHaveLength(0);
    }
    expect(policyErrors(ts, biome, replace(pkg, 'lint', 'biome check'))).not.toHaveLength(0);
    expect(policyErrors(ts, biome, replace(pkg, 'typecheck', 'echo ok'))).not.toHaveLength(0);
    expect(policyErrors(ts, biome, replace(pkg, 'format:lua', 'stylua scripts script-modules'))).not.toHaveLength(0);
});
test('reject language-specific lint bypasses and narrowed formatting coverage', () => {
    const formatter = { quoteStyle: 'single' };
    const javascript = { formatter, linter: { enabled: false } };
    expect(policyErrors(ts, replace(biome, 'javascript', javascript), pkg)).not.toHaveLength(0);
    expect(policyErrors(ts, replace(biome, 'formatter', { includes: [] }), pkg)).not.toHaveLength(0);
});

test('omit absent values while keeping null, false, zero and empty strings', () => {
    expect(compact({ missing: undefined, n: null, b: false, i: 0, s: '' })).toStrictEqual({
        n: null,
        b: false,
        i: 0,
        s: '',
    });
    expect(required(0)).toBe(0);
    expect(() => required(undefined)).toThrow();
});
