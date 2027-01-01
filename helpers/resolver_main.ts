import './lib/env.ts';

async function main(argv: string[]): Promise<number> {
    if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
        console.log('Usage: bun helpers/resolver_main.ts jd <HosterId> <url> | jd-crawl <DecrypterId> <url>');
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
        const { runProxy } = await import('./plugins/hosters/PpvSt.ts');
        runProxy(Number.parseInt(argv[1], 10), argv[2], argv[3] || '');
        return 0;
    }
    if (argv[0] === '--timstreams-proxy') {
        const { runProxy } = await import('./plugins/hosters/TimStreams.ts');
        runProxy(Number.parseInt(argv[1], 10), argv[2], argv[3] || '');
        return 0;
    }
    if (argv[0] === 'jd') {
        const [, pluginId = '', targetUrl = ''] = argv;
        const { runWithDeadline } = await import('./lib/deadline.ts');
        const { pluginDeadlineSec, resolveJdHoster } = await import('./lib/chain.ts');
        const sec = (await pluginDeadlineSec('hoster', pluginId)) ?? 35;
        const res = await runWithDeadline(() => resolveJdHoster(pluginId, targetUrl), sec, pluginId || 'jd');
        console.log(JSON.stringify(res));
        return 0;
    }
    if (argv[0] === 'jd-crawl') {
        const [, pluginId = '', targetUrl = ''] = argv;
        const { runWithDeadline } = await import('./lib/deadline.ts');
        const { pluginDeadlineSec, resolveJdDecrypter } = await import('./lib/chain.ts');
        const sec = (await pluginDeadlineSec('decrypter', pluginId)) ?? 40;
        const res = await runWithDeadline(() => resolveJdDecrypter(pluginId, targetUrl), sec, pluginId || 'jd-crawl');
        console.log(JSON.stringify(res));
        return 0;
    }
    if (argv[0] === '--refresh-ad-hosts') {
        const { dirname } = await import('node:path');
        const { refreshAllDebridHostsCache } = await import('./plugins/hosters/AllDebridCom.ts');
        const mpvDir = dirname(dirname(import.meta.path));
        const force = argv.includes('--force');
        const res = await refreshAllDebridHostsCache(mpvDir, force);
        console.log(JSON.stringify(res));
        return 0;
    }
    if (argv[0] === '--refresh-rd-hosts') {
        const { dirname } = await import('node:path');
        const { refreshRealDebridHostsCache } = await import('./plugins/hosters/RealDebridCom.ts');
        const mpvDir = dirname(dirname(import.meta.path));
        const force = argv.includes('--force');
        const res = await refreshRealDebridHostsCache(mpvDir, force);
        console.log(JSON.stringify(res));
        return 0;
    }

    console.log(JSON.stringify({ success: false, error: `unknown command '${argv[0]}'` }));
    return 2;
}

if (import.meta.main) {
    const code = await main(process.argv.slice(2));
    if (code !== 0) process.exit(code);
}
