import { expect, test } from 'bun:test';
import { updateConstants } from '../jd_sync.ts';
import { commentErrors, jsonBoundaryErrors } from '../lib/source_checks.ts';
import { renderAllDebridHostsLua } from '../plugins/hosters/AllDebridCom.ts';

test('reject TypeScript line, block, documentation, directive and sync comments', () => {
    const source = [
        'const a = 1; // trailing',
        '/* block */',
        '/** doc */',
        '// @ts-ignore',
        '// >>> JD-SYNC: example',
        'const b = `value $'.concat('{a /* nested */}`;'),
    ].join('\n');
    const errors = commentErrors('test.ts', source);
    expect(errors).toHaveLength(6);
    expect(errors[5]).toStartWith('test.ts:6:');
});

test('allow TypeScript literals and executable hashbangs', () => {
    const source = [
        '#!/usr/bin/env bun',
        "const url = 'https://test.invalid';",
        'const text = `/* string */`;',
        'const regex = /[//]/;',
    ].join('\n');
    expect(commentErrors('test.ts', source)).toEqual([]);
});

test('recognize Lua long brackets and quoted comment delimiters', () => {
    const source = 'local text = [=[--literal]=]\nlocal other = "--"';
    expect(commentErrors('test.lua', source)).toEqual([]);
    expect(commentErrors('test.lua', `${source} -- trailing\n--[==[long\ncomment]==]`)).toHaveLength(2);
    expect(commentErrors('cache.lua', renderAllDebridHostsLua(['test.invalid']))).toEqual([]);
});

test('sync only changes requested exported initializers and is idempotent', () => {
    const source =
        "export const A: string = 'old';\nconst keep = 'export const A = 0;';\nexport const B = new Set(['x']);";
    const body = "export const B = new Set(['y','z']);\nexport const A = 'changed';";
    const { newText, changed } = updateConstants(source, body);
    expect(changed).toBeTrue();
    expect(newText).toBe(source.replace("'old'", "'changed'").replace("['x']", "['y','z']"));
    expect(commentErrors('test.ts', newText)).toEqual([]);
    expect(updateConstants(newText, body).changed).toBeFalse();
    expect(() => updateConstants(source, 'export const MISSING = 1;')).toThrow('Missing exported constant');
});

test('reject direct JSON decoders and bound methods', () => {
    for (const source of [
        'JSON.parse(raw)',
        'const decode = JSON["parse"]',
        'const {parse: decode} = JSON',
        'response.json()',
        'request?.json?.()',
        'response["json"]()',
        'response.json.bind(response)',
        'response[`json`].call(response)',
    ])
        expect(jsonBoundaryErrors('test.ts', source)).toHaveLength(1);
});

test('allow JSON data fields, serialization and literals', () => {
    const source = 'const {json} = data; Response.json(data.json); JSON.stringify(json); "response.json()";';
    expect(jsonBoundaryErrors('test.ts', source)).toEqual([]);
});
