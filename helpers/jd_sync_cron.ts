import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
    applyFacts,
    DEFAULT_MIRROR,
    type ExtractedFacts,
    extractFacts,
    PLUGINS,
    pullMirror,
    report,
} from './jd_sync.ts';
import { refreshAllDebridHostsCache } from './plugins/hosters/AllDebridCom.ts';
import { refreshRealDebridHostsCache } from './plugins/hosters/RealDebridCom.ts';

const MPV_DIR = dirname(dirname(import.meta.path));
const MIRROR = process.env.JD_MIRROR || DEFAULT_MIRROR;

const TRACKED_PLUGINS = new Set([
    'AllDebridCom.java',
    'Bunkr.java',
    'BunkrAlbum.java',
    'CyberfileSu.java',
    'FileDitchCom.java',
    'FilesterMe.java',
    'FilesterMeFolder.java',
    'GenericYetiShareFolder.java',
    'GoFileIoCrawler.java',
    'GofileIo.java',
    'LulustreamCom.java',
    'PixeldrainCom.java',
    'SaintTo.java',
]);

const PLUGIN_FILES: Record<string, string[]> = {
    fileditch: ['helpers/plugins/hosters/FileDitchCom.ts', 'scripts/resolvers.lua'],
    filester: ['helpers/plugins/hosters/FilesterMe.ts', 'scripts/resolvers.lua'],
    gofile: ['helpers/plugins/hosters/GofileIo.ts', 'scripts/resolvers.lua'],
    cyberfile: ['helpers/plugins/hosters/CyberfileSu.ts', 'scripts/resolvers.lua'],
    pixeldrain: ['helpers/plugins/decrypters/BuiltinFolder.ts', 'scripts/resolvers.lua'],
    lulustream: ['helpers/plugins/hosters/LulustreamCom.ts', 'scripts/resolvers.lua'],
};

function git(cwd: string, ...args: string[]) {
    return spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 120_000 });
}

function isDir(p: string): boolean {
    try {
        return statSync(p).isDirectory();
    } catch {
        return false;
    }
}

function isFile(p: string): boolean {
    try {
        return statSync(p).isFile();
    } catch {
        return false;
    }
}

function covered(plugin: string, domain: string, blob: string): boolean {
    const plain = blob.replaceAll('\\', '').replaceAll('%', '');
    if (plain.includes(domain.toLowerCase())) return true;
    if (plugin === 'pixeldrain' && domain.startsWith('pixeldrain.')) {
        const grouped = /pixeldrain\.\(\?:([^)]*)\)/.exec(plain);
        if (grouped) return grouped[1].split('|').includes(domain.split('.').slice(1).join('.'));
    }
    const labels = domain.split('.');
    return labels.length >= 2 && plain.includes(labels[labels.length - 2]);
}

function unreferenced(facts: ExtractedFacts): string[] {
    const notes: string[] = [];
    for (const [plugin, files] of Object.entries(PLUGIN_FILES)) {
        const entry = facts[plugin as keyof ExtractedFacts] as { domains?: string[] } | undefined;
        const domains = entry?.domains ?? [];
        if (domains.length === 0) continue;
        let blob = '';
        for (const rel of files) {
            const p = join(MPV_DIR, rel);
            if (isFile(p)) blob += readFileSync(p, 'utf8').toLowerCase();
        }
        const missing = domains.filter((d) => !covered(plugin, d, blob));
        if (missing.length > 0) {
            notes.push(`${plugin}: upstream domain(s) not referenced locally: ${missing.join(', ')}`);
        }
    }
    return notes;
}

function lastSyncSha(): string {
    const out = git(MPV_DIR, 'log', '--format=%s', '-60').stdout || '';
    for (const line of out.split(/\r?\n/)) {
        const m = /^sync: JDownloader mirror ([0-9a-f]{7,40})\b/.exec(line.trim());
        if (m) return m[1];
    }
    return '';
}

function upstreamChanges(since: string, depth = 30): string[] {
    const args = since
        ? ['diff', '--name-only', `${since}..HEAD`, '--', PLUGINS]
        : ['log', `-${depth}`, '--name-only', '--format=', '--', PLUGINS];
    const out = git(MIRROR, ...args);
    if (out.status !== 0) return [];
    const names = new Set(
        (out.stdout || '')
            .split(/\r?\n/)
            .map((l) => l.trim().split('/').pop() || '')
            .filter(Boolean),
    );
    return Array.from(names)
        .filter((n) => TRACKED_PLUGINS.has(n))
        .sort();
}

async function main(): Promise<number> {
    if (!isDir(join(MIRROR, PLUGINS))) {
        console.log(`jd_sync: mirror missing at ${MIRROR} - nothing done`);
        return 0;
    }

    const [pulledOk, pulledDetail] = pullMirror(MIRROR);
    const facts = extractFacts(MIRROR);
    const changed = applyFacts(facts, MPV_DIR);
    const driftAfter = report(extractFacts(MIRROR), MPV_DIR);
    const notes = unreferenced(facts);
    const adRefresh = await refreshAllDebridHostsCache(MPV_DIR, false).catch((err) => ({
        updated: false,
        count: 0,
        error: err instanceof Error ? err.message : String(err),
    }));
    const rdRefresh = await refreshRealDebridHostsCache(MPV_DIR, false).catch((err) => ({
        updated: false,
        count: 0,
        error: err instanceof Error ? err.message : String(err),
    }));

    let commit = '';
    if (changed.length > 0) {
        git(MPV_DIR, 'add', '--', ...changed);
        if ((git(MPV_DIR, 'status', '--porcelain').stdout || '').trim()) {
            const mirrorHead = (git(MIRROR, 'rev-parse', '--short', 'HEAD').stdout || '').trim();
            const message =
                `sync: JDownloader mirror ${mirrorHead}\n\n` +
                `Regenerated from ${PLUGINS} (jd_sync.ts --apply):\n` +
                changed.map((n) => `- ${n}`).join('\n');
            const done = git(
                MPV_DIR,
                '-c',
                'user.name=jd-sync',
                '-c',
                'user.email=jd-sync@local',
                'commit',
                '-q',
                '-m',
                message,
            );
            commit =
                (done.stdout || '').trim() ||
                (done.status === 0 ? 'committed' : `commit failed: ${(done.stderr || '').trim()}`);
        }
    }

    const headShort = (git(MIRROR, 'rev-parse', '--short', 'HEAD').stdout || '').trim();
    const lastSync = lastSyncSha();
    const moved = upstreamChanges(lastSync);

    const lines = [
        `mirror: ${headShort} (pull ${pulledOk ? 'ok' : `FAILED - ${pulledDetail}`})`,
        `blocks: ${changed.length > 0 ? changed.join(', ') : 'unchanged'}${commit ? ` [${commit}]` : ''}`,
        `alldebrid hosts cache: ${adRefresh.updated ? `updated (${adRefresh.count})` : adRefresh.error ? `skipped (${adRefresh.error})` : `fresh (${adRefresh.count})`}`,
        `realdebrid hosts cache: ${rdRefresh.updated ? `updated (${rdRefresh.count})` : rdRefresh.error ? `skipped (${rdRefresh.error})` : `fresh (${rdRefresh.count})`}`,
        `drift after apply: ${driftAfter.length}`,
        `plugins changed upstream ${lastSync ? `since ${lastSync}` : "in the mirror's last 30 commits (no sync baseline yet)"}: ${moved.length > 0 ? moved.join(', ') : 'none'}`,
        ...driftAfter.map((item) => `  • ${item}`),
    ];
    if (notes.length > 0) {
        lines.push('notes:', ...notes.map((n) => `  • ${n}`));
    }
    console.log(lines.join('\n'));
    return 0;
}

if (import.meta.main) {
    process.exit(await main());
}
