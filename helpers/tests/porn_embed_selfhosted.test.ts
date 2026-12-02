import { expect, test } from 'bun:test';
import { selfHostedHosterId } from '../engines/porn_embed.ts';

test('self-hosted fallback targets the sibling hoster plugin only', () => {
    expect(selfHostedHosterId('https://hanime.tv/videos/hentai/x')).toBe('HanimeTv');
    expect(selfHostedHosterId('https://no-such-plugin-host.example/v/1')).toBeUndefined();
});
