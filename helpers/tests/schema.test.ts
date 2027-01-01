import { expect, test } from 'bun:test';
import { adHosts, adResponse, ppvStreams } from '../lib/resolver_schemas.ts';
import * as schema from '../lib/schema.ts';
import { parseFourSharedChangeDir } from '../plugins/decrypters/FourSharedComFolder.ts';
import { parseTeraboxListPage } from '../plugins/decrypters/TeraboxComFolder.ts';
import { pickVideoFileRendition } from '../plugins/kvs_shared.ts';

test('validate nested response fields without discarding unrelated data', async () => {
    const value = await schema.response(Response.json({ data: { filename: 'movie', extra: true } }));
    const validated = schema.read(value, adResponse);
    expect(validated.data?.filename).toBe('movie');
    expect(value).toBe(validated);
    expect(validated.data).toHaveProperty('extra', true);
    expect(() => schema.read({ data: { filename: 42 } }, adResponse)).toThrow('Invalid response shape');
});

test('distinguish absent fields from invalid objects and explicit undefined', () => {
    expect(schema.read({}, adResponse)).toEqual({});
    for (const value of [null, [], { data: [] }, { data: undefined }, { data: { filesize: Infinity } }]) {
        expect(schema.tryRead(value, adResponse)).toBeUndefined();
    }
});

test('validate every entry in dictionaries and nested arrays', () => {
    const hosts = { first: { domain: 'example.org' }, second: { domains: [false] } };
    expect(schema.tryRead({ data: { hosts } }, adHosts)).toBeUndefined();
    expect(
        schema.tryRead({ streams: [{ streams: [{ substreams: [{ id: 1 }, { id: false }] }] }] }, ppvStreams),
    ).toBeUndefined();
});

test('skip malformed list entries while keeping usable files and video renditions', () => {
    const url = 'https://example.org/video';
    expect(pickVideoFileRendition([null, 1, { format: '_hd.mp4', video_url: url }])).toEqual({ url, height: 720 });
    expect(parseFourSharedChangeDir({ info: { files: [null, { id: 'abc' }], dirs: false } })).toHaveLength(1);
    expect(parseTeraboxListPage({ errno: 0, list: [{ dlink: false }, null, { dlink: url }] })).toEqual({
        errno: 0,
        list: [{ dlink: url }],
    });
});
