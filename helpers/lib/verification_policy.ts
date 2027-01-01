import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as schema from './schema.ts';

const requiredFlags = [
    'strict',
    'noImplicitOverride',
    'noUncheckedSideEffectImports',
    'verbatimModuleSyntax',
    'isolatedModules',
    'noEmit',
    'noUncheckedIndexedAccess',
    'exactOptionalPropertyTypes',
    'noPropertyAccessFromIndexSignature',
    'noImplicitReturns',
    'noFallthroughCasesInSwitch',
    'noUnusedLocals',
    'noUnusedParameters',
];

const sources = ['helpers/**/*.ts', 'script-opts/*.ts'];
const commands = {
    check: 'bun helpers/check.ts',
    'format:lua': 'stylua --verify scripts script-modules',
    typecheck: 'tsc --noEmit',
    lint: 'biome check --error-on-warnings',
    'test:links': 'bun helpers/test_links.ts',
};

function object(value: unknown): Record<string, unknown> & {
    compilerOptions?: unknown;
    include?: unknown;
    linter?: unknown;
    rules?: unknown;
    files?: unknown;
    enabled?: unknown;
    preset?: unknown;
    formatter?: unknown;
    javascript?: unknown;
    correctness?: unknown;
    suspicious?: unknown;
    noExplicitAny?: unknown;
    scripts?: unknown;
} {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a configuration object');
    return Object.fromEntries(Object.entries(value));
}

export function policyErrors(tsConfig: unknown, biomeConfig: unknown, manifest: unknown): string[] {
    const errors: string[] = [];
    const ts = object(tsConfig);
    const options = object(ts.compilerOptions);
    for (const flag of requiredFlags) if (options[flag] !== true) errors.push(`tsconfig.json: enable ${flag}`);
    const disabled = ['allowUnreachableCode', 'allowUnusedLabels'];
    for (const key of disabled) if (options[key] !== false) errors.push(`tsconfig.json: set ${key} to false`);
    for (const [key, value] of Object.entries(options)) {
        if (
            (value === false && !disabled.includes(key)) ||
            (['skipLibCheck', 'skipDefaultLibCheck', 'noCheck'].includes(key) && value === true)
        )
            errors.push(`tsconfig.json: forbidden override ${key}`);
    }
    if ('exclude' in ts || 'extends' in ts || JSON.stringify(ts.include) !== JSON.stringify(sources))
        errors.push('tsconfig.json: restore full source coverage');
    const biome = object(biomeConfig);
    const linter = object(biome.linter);
    const javascript = object(biome.javascript);
    const formatter = object(biome.formatter);
    const rules = object(linter.rules);
    if (
        'extends' in biome ||
        'overrides' in biome ||
        JSON.stringify(biome.files) !== JSON.stringify({ includes: sources }) ||
        'includes' in linter ||
        linter.enabled === false ||
        rules.preset !== 'recommended' ||
        'includes' in formatter ||
        formatter.enabled === false ||
        object(javascript.linter ?? {}).enabled === false ||
        object(javascript.formatter).enabled === false
    )
        errors.push('biome.json: restore formatting, recommended lint rules and full source coverage');
    const correctness = object(rules.correctness);
    for (const key of [
        'noUndeclaredDependencies',
        'noUnusedImports',
        'noUnusedVariables',
        'noUnreachable',
        'noUndeclaredVariables',
        'noUnusedFunctionParameters',
    ]) {
        if (correctness[key] !== 'error') errors.push(`biome.json: require ${key} as an error`);
    }
    const extra = {
        style: ['noNonNullAssertion'],
        nursery: [
            'noUnsafeTypeAssertion',
            'noUnsafeReturn',
            'noMisusedPromises',
            'noFloatingPromises',
            'useAwaitThenable',
        ],
    };
    for (const [group, names] of Object.entries(extra)) {
        const configured = object(rules[group] ?? {});
        for (const name of names)
            if (configured[name] !== 'error') errors.push(`biome.json: require ${name} as an error`);
    }
    if (object(rules.suspicious).noExplicitAny !== 'error')
        errors.push('biome.json: require noExplicitAny as an error');
    for (const [group, settings] of Object.entries(rules)) {
        if (group === 'preset') continue;
        for (const [key, severity] of Object.entries(object(settings))) {
            if (severity !== 'error') errors.push(`biome.json: do not weaken ${group}/${key}`);
        }
    }
    const scripts = object(object(manifest).scripts);
    for (const [name, command] of Object.entries(commands))
        if (scripts[name] !== command) errors.push(`package.json: expected ${name} to run ${command}`);
    return errors;
}

const luaGroups = ['type-check', 'unbalanced', 'ambiguity', 'await'];
const luaDiagnostics = ['unreachable-code', 'code-after-break', 'unused-label'];
const seleneRules = `almost_swapped bad_string_escape compare_nan constant_table_comparison deprecated divide_by_zero
duplicate_keys empty_if empty_loop global_usage if_same_then_else ifs_same_cond incorrect_standard_library_use
invalid_lint_filter mismatched_arg_count mixed_table multiple_statements must_use parenthese_conditions shadowing
suspicious_reverse_loop type_check_inside_call unbalanced_assignments undefined_variable unscoped_variables unused_variable`.split(
    /\s+/,
);

function settings(names: string[], value: string) {
    return Object.fromEntries(names.map((name) => [name, value]));
}

export function luaPolicyErrors(lua: unknown, selene: unknown, stylua: unknown): string[] {
    const errors: string[] = [];
    const expected: Record<string, unknown> = {
        'runtime.version': 'LuaJIT',
        'runtime.pathStrict': true,
        'runtime.path': ['?.lua', 'script-modules/?.lua', 'scripts/file-browser/?.lua'],
        'diagnostics.globals': ['mp', '_ENV'],
        'diagnostics.groupFileStatus': settings(luaGroups, 'Any'),
        'diagnostics.groupSeverity': settings(luaGroups, 'Error'),
        'diagnostics.neededFileStatus': settings(luaDiagnostics, 'Any'),
        'diagnostics.severity': settings(luaDiagnostics, 'Error'),
        'hint.awaitPropagate': true,
        'type.weakUnionCheck': false,
        'type.weakNilCheck': false,
        'type.castNumberToInteger': false,
        'type.inferParamType': true,
        'type.checkTableShape': true,
        'workspace.checkThirdParty': false,
    };
    const actual = object(lua);
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
        if (!isDeepStrictEqual(actual[key], expected[key])) errors.push(`.luarc.json: restore strict setting ${key}`);
    }
    if (!isDeepStrictEqual(selene, { std: 'mpv+lua52+lua51', lints: settings(seleneRules, 'deny') }))
        errors.push('selene.toml: restore all required deny rules and the mpv standard library');
    if (
        !isDeepStrictEqual(stylua, {
            syntax: 'LuaJIT',
            indent_type: 'Spaces',
            indent_width: 4,
            column_width: 120,
            quote_style: 'AutoPreferDouble',
        })
    )
        errors.push('stylua.toml: restore LuaJIT formatting settings');
    return errors;
}

export function checkPolicy(root: string): number {
    const read = (file: string): unknown => schema.parse(readFileSync(join(root, file), 'utf8'));
    const errors = policyErrors(read('tsconfig.json'), read('biome.json'), read('package.json'));
    errors.push(
        ...luaPolicyErrors(
            read('.luarc.json'),
            Bun.TOML.parse(readFileSync(join(root, 'selene.toml'), 'utf8')),
            Bun.TOML.parse(readFileSync(join(root, 'stylua.toml'), 'utf8')),
        ),
    );
    if (existsSync(join(root, '.styluaignore'))) errors.push('Remove .styluaignore to format all Lua sources');
    for (const error of errors) console.error(error);
    return errors.length ? 1 : 0;
}
