/**
 * Single CLI entry point for all mpv TypeScript/Bun resolvers.
 *
 * Usage (JSON on stdout, exit 0):
 *   bun helpers/resolver_main.ts <site> <url> [extra]
 *   bun helpers/resolver_main.ts --sites
 *   bun helpers/resolver_main.ts --proxy-daemon
 *   bun helpers/resolver_main.ts --ppv-proxy <port> <m3u8> [referer]
 *   bun helpers/resolver_main.ts --timstreams-proxy <port> <m3u8> [referer]
 */

import './lib/env.ts';

export const SITES = [
    'alldebrid',
    'bunkr',
    'cyberdrop',
    'cyberfile',
    'dood',
    'fileditch',
    'filester',
    'folder',
    'gofile',
    'lulustream',
    'mydaddy',
    'ppv',
    'timstreams',
    'turbocr',
] as const;

type SiteKey = (typeof SITES)[number];

async function runSite(site: SiteKey, rest: string[]): Promise<number> {
    const [arg1 = '', arg2] = rest;
    let result: unknown;
    switch (site) {
        case 'alldebrid':
            result = await (await import('./resolvers/alldebrid.ts')).cli(arg1);
            break;
        case 'bunkr':
            result = await (await import('./resolvers/bunkr.ts')).cli(arg1);
            break;
        case 'cyberdrop':
            result = await (await import('./resolvers/cyberdrop.ts')).cli(arg1);
            break;
        case 'cyberfile':
            result = await (await import('./resolvers/cyberfile.ts')).cli(arg1);
            break;
        case 'dood':
            result = await (await import('./resolvers/dood.ts')).cli(arg1);
            break;
        case 'fileditch':
            result = await (await import('./resolvers/fileditch.ts')).cli(arg1);
            break;
        case 'filester':
            result = await (await import('./resolvers/filester.ts')).cli(arg1, arg2);
            break;
        case 'folder':
            result = await (await import('./resolvers/folder.ts')).cli(arg1, arg2);
            break;
        case 'gofile':
            result = await (await import('./resolvers/gofile.ts')).cli(arg1);
            break;
        case 'lulustream':
            result = await (await import('./resolvers/lulustream.ts')).cli(arg1);
            break;
        case 'mydaddy':
            result = await (await import('./resolvers/mydaddy.ts')).cli(arg1);
            break;
        case 'ppv':
            result = await (await import('./resolvers/ppv.ts')).cli(arg1);
            break;
        case 'timstreams':
            result = await (await import('./resolvers/timstreams.ts')).cli(arg1);
            break;
        case 'turbocr':
            result = await (await import('./resolvers/turbocr.ts')).cli(arg1);
            break;
    }
    console.log(JSON.stringify(result));
    return 0;
}

async function main(argv: string[]): Promise<number> {
    if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
        console.log('Usage: bun helpers/resolver_main.ts <site> <url> [extra] | --sites');
        return 0;
    }
    if (argv[0] === '--sites') {
        console.log(SITES.join('\n'));
        return 0;
    }
    if (argv[0] === '--proxy-daemon') {
        const { runCyberfileProxyDaemon } = await import('./lib/cyberfile_proxy.ts');
        runCyberfileProxyDaemon();
        return 0;
    }
    if (argv[0] === '--stream-proxy') {
        const { runStreamProxyDaemon } = await import('./lib/stream_proxy.ts');
        runStreamProxyDaemon();
        return 0;
    }
    if (argv[0] === '--stream-wrap') {
        const { ensureStreamProxyAndRegister } = await import('./lib/stream_proxy.ts');
        const targetUrl = argv[1] || '';
        let headers: Record<string, string> = {};
        if (argv[2]) {
            try {
                headers = JSON.parse(argv[2]) as Record<string, string>;
            } catch {
                headers = {};
            }
        }
        const res = await ensureStreamProxyAndRegister(import.meta.path, targetUrl, headers);
        console.log(JSON.stringify(res));
        return 0;
    }
    if (argv[0] === '--ppv-proxy') {
        const { runProxy } = await import('./resolvers/ppv.ts');
        runProxy(Number.parseInt(argv[1], 10), argv[2], argv[3] || '');
        return 0;
    }
    if (argv[0] === '--timstreams-proxy') {
        const { runProxy } = await import('./resolvers/timstreams.ts');
        runProxy(Number.parseInt(argv[1], 10), argv[2], argv[3] || '');
        return 0;
    }
    if (argv[0] === 'jd') {
        const [, pluginId = '', targetUrl = ''] = argv;
        const { runWithDeadline } = await import('./lib/deadline.ts');
        const { resolveJdHoster } = await import('./lib/chain.ts');
        const res = await runWithDeadline(() => resolveJdHoster(pluginId, targetUrl), 35, pluginId || 'jd');
        console.log(JSON.stringify(res));
        return 0;
    }
    if (argv[0] === 'jd-crawl') {
        const [, pluginId = '', targetUrl = ''] = argv;
        const { runWithDeadline } = await import('./lib/deadline.ts');
        const { resolveJdDecrypter } = await import('./lib/chain.ts');
        const res = await runWithDeadline(() => resolveJdDecrypter(pluginId, targetUrl), 40, pluginId || 'jd-crawl');
        console.log(JSON.stringify(res));
        return 0;
    }
    if (argv[0] === '--refresh-ad-hosts') {
        const { dirname } = await import('node:path');
        const { refreshAllDebridHostsCache } = await import('./resolvers/alldebrid.ts');
        const mpvDir = dirname(dirname(import.meta.path));
        const force = argv.includes('--force');
        const res = await refreshAllDebridHostsCache(mpvDir, force);
        console.log(JSON.stringify(res));
        return 0;
    }

    const [site, ...rest] = argv;
    if (!(SITES as readonly string[]).includes(site)) {
        console.log(JSON.stringify({ success: false, error: `unknown site '${site}'; try --sites` }));
        return 2;
    }
    return runSite(site as SiteKey, rest);
}

if (import.meta.main) {
    const code = await main(process.argv.slice(2));
    if (code !== 0) process.exit(code);
}
