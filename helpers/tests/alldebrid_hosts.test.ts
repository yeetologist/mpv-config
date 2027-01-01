import { describe, expect, test } from 'bun:test';
import { parseAllDebridHostsPayload, renderAllDebridHostsLua } from '../plugins/hosters/AllDebridCom.ts';

describe('AllDebrid dynamic host list parsing', () => {
    test('extracts active domains and excludes Pixeldrain and existing 15 resolvers', () => {
        const payload = {
            status: 'success',
            data: {
                hosts: {
                    onefichier: { domain: '1fichier.com', domains: ['1fichier.com', 'alterupload.com'], status: true },
                    katfile: { domain: 'katfile.com', domains: ['katfile.com', 'katfile.cloud'], status: true },
                    offlinehost: { domain: 'deadhost.org', domains: ['deadhost.org'], status: false },
                    pixeldrain: { domain: 'pixeldrain.com', domains: ['pixeldrain.com', 'pixeldra.in'], status: true },
                    gofile: { domain: 'gofile.io', domains: ['gofile.io'], status: true },
                    dood: { domain: 'doodstream.com', domains: ['dood.re', 'doodstream.com'], status: true },
                },
                streams: {
                    streamtape: { domain: 'streamtape.com', domains: ['streamtape.com'], status: true },
                },
            },
        };

        const domains = parseAllDebridHostsPayload(payload);
        expect(domains).toContain('1fichier.com');
        expect(domains).toContain('alterupload.com');
        expect(domains).toContain('katfile.com');
        expect(domains).toContain('katfile.cloud');
        expect(domains).toContain('streamtape.com');

        expect(domains).not.toContain('deadhost.org');
        expect(domains).not.toContain('pixeldrain.com');
        expect(domains).not.toContain('pixeldra.in');
        expect(domains).not.toContain('gofile.io');
        expect(domains).not.toContain('dood.re');
        expect(domains).not.toContain('doodstream.com');
    });

    test('renders valid Lua cache table', () => {
        const lua = renderAllDebridHostsLua(['1fichier.com', 'katfile.com'], 1700000000);
        expect(lua).toContain('generated_at = 1700000000,');
        expect(lua).toContain('["1fichier.com"] = true,');
        expect(lua).toContain('["katfile.com"] = true,');
    });
});
