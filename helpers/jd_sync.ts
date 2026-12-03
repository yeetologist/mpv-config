/**
 * Keep the mpv resolvers' upstream facts in step with the JDownloader mirror.
 *
 * Extracts declarative facts (plugin domain lists, Bunkr main/dead domains,
 * AllDebrid API base) from D:\Documents\Github\jdownloader_mirror and rewrites
 * the generated blocks between `// >>> JD-SYNC:` / `// <<< JD-SYNC:` markers.
 *
 * Exit codes: 0 = in sync (or applied), 1 = drift found with --check, 2 = error.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import './lib/env.ts';
import { auditCoverage, buildCatalogAndRegistry } from './jd_catalog_builder.ts';

export const DEFAULT_MIRROR = process.env.JD_MIRROR || '';
export const DEFAULT_MPV = join(process.env.APPDATA || '', 'mpv');
export const PLUGINS = 'svn_trunk/src/jd/plugins';

export const SOURCES: Record<string, [string, string]> = {
    bunkr: ['decrypter/BunkrAlbum.java', 'Bunkr'],
    fileditch: ['hoster/FileDitchCom.java', 'FileDitch'],
    filester: ['hoster/FilesterMe.java', 'Filester'],
    gofile: ['hoster/GofileIo.java', 'Gofile'],
    pixeldrain: ['hoster/PixeldrainCom.java', 'Pixeldrain'],
    saint: ['hoster/SaintTo.java', 'Saint/turbo.cr'],
    cyberfile: ['hoster/CyberfileSu.java', 'Cyberfile'],
    dood: ['hoster/DoodstreamCom.java', 'DoodStream'],
    lulustream: ['hoster/LulustreamCom.java', 'LuluStream'],
    alldebrid: ['hoster/AllDebridCom.java', 'AllDebrid'],
};

export interface ExtractedFacts {
    sources: Record<string, { file: string; checked: boolean }>;
    drift_notes: string[];
    bunkr?: {
        main_domain: string | null;
        album_domains: string[];
        dead_domains: string[];
        line_main: number | null;
    };
    fileditch?: { domains: string[] };
    filester?: { domains: string[] };
    gofile?: { domains: string[] };
    pixeldrain?: { domains: string[] };
    saint?: { domains: string[] };
    cyberfile?: { domains: string[] };
    dood?: { domains: string[] };
    alldebrid?: {
        api_base: string | null;
        api_base_old: string | null;
        line_api_base: number | null;
    };
    lulustream?: {
        domains: string[];
        dead_domains: string[];
    };
}

function readText(p: string): string {
    return readFileSync(p, 'utf8');
}

function isFile(p: string): boolean {
    try {
        return statSync(p).isFile();
    } catch {
        return false;
    }
}

function isDir(p: string): boolean {
    try {
        return statSync(p).isDirectory();
    } catch {
        return false;
    }
}

function lineOf(text: string, needle: string): number | null {
    const idx = text.indexOf(needle);
    if (idx < 0) return null;
    return text.slice(0, idx).split('\n').length;
}

function firstDomainArray(text: string): string[] {
    const m = /new\s+String\[\]\s*\{([^}]*)\}/s.exec(text);
    if (!m) return [];
    return Array.from(m[1].matchAll(/"([^"]+)"/g), (x) => x[1]);
}

function arrayInsideMethod(text: string, method: string): string[] {
    const start = text.indexOf(method);
    if (start < 0) return [];
    const segment = text.slice(start, start + 4000);
    const m = /new\s+String\[\]\s*\{([^}]*)\}/s.exec(segment);
    if (!m) return [];
    return Array.from(m[1].matchAll(/"([^"]+)"/g), (x) => x[1]);
}

function addsInsideMethod(text: string, method: string): string[] {
    const start = text.indexOf(method);
    if (start < 0) return [];
    const end = text.indexOf('\n    }', start);
    const segment = text.slice(start, end > start ? end : start + 4000);
    return Array.from(segment.matchAll(/\.add\(\s*"([^"]+)"\s*\)/g), (x) => x[1]);
}

function stringConstant(text: string, name: string): string | null {
    const m = new RegExp(`${name}\\s*=\\s*"([^"]+)"`).exec(text);
    return m ? m[1] : null;
}

function sortedUnique(arr: string[]): string[] {
    return Array.from(new Set(arr)).sort();
}

export function extractFacts(mirror: string): ExtractedFacts {
    const base = join(mirror, PLUGINS);
    const facts: ExtractedFacts = { sources: {}, drift_notes: [] };

    const load = (key: string): string | null => {
        const [rel] = SOURCES[key];
        const p = join(base, rel);
        if (!isFile(p)) {
            facts.drift_notes.push(`${rel} missing from the mirror`);
            return null;
        }
        facts.sources[key] = { file: rel, checked: true };
        return readText(p);
    };

    const bunkr = load('bunkr');
    if (bunkr) {
        facts.bunkr = {
            main_domain: stringConstant(bunkr, 'MAIN_BUNKR_DOMAIN'),
            album_domains: sortedUnique(arrayInsideMethod(bunkr, 'getPluginDomains')),
            dead_domains: sortedUnique(arrayInsideMethod(bunkr, 'getDeadDomains')),
            line_main: lineOf(bunkr, 'MAIN_BUNKR_DOMAIN'),
        };
    }

    for (const key of ['fileditch', 'filester', 'gofile', 'pixeldrain', 'saint', 'cyberfile', 'dood'] as const) {
        const text = load(key);
        if (text) facts[key] = { domains: sortedUnique(firstDomainArray(text)) };
    }

    const alldebrid = load('alldebrid');
    if (alldebrid) {
        facts.alldebrid = {
            api_base: stringConstant(alldebrid, 'api_base_v_41'),
            api_base_old: stringConstant(alldebrid, 'api_base_v_40'),
            line_api_base: lineOf(alldebrid, 'api_base_v_41'),
        };
    }

    const lulustream = load('lulustream');
    if (lulustream) {
        const dead = arrayInsideMethod(lulustream, 'getDeadDomains');
        facts.lulustream = {
            domains: sortedUnique(firstDomainArray(lulustream)),
            dead_domains: sortedUnique(dead.length > 0 ? dead : addsInsideMethod(lulustream, 'getDeadDomains')),
        };
    }

    return facts;
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tsSet(name: string, values: string[]): string {
    if (values.length === 0) return `export const ${name} = new Set<string>();`;
    const inner = values.map((v) => `    '${v}',`).join('\n');
    return `export const ${name} = new Set([\n${inner}\n]);`;
}

function renderBlock(key: string, source: string, body: string): string {
    return `// >>> JD-SYNC: ${key} (generated from ${source}; run helpers/jd_sync.ts --apply)\n${body.trimEnd()}\n// <<< JD-SYNC: ${key}`;
}

function subBlock(text: string, key: string, source: string, body: string): { newText: string; changed: boolean } {
    const startPrefix = escapeRegExp(`// >>> JD-SYNC: ${key} `);
    const endMarker = escapeRegExp(`// <<< JD-SYNC: ${key}`);
    const pat = new RegExp(`${startPrefix}[\\s\\S]*?${endMarker}`);
    const block = renderBlock(key, source, body);
    if (!pat.test(text)) return { newText: text, changed: false };
    const newText = text.replace(pat, () => block);
    return { newText, changed: newText !== text };
}

function pixeldrainRegex(domains: string[]): string {
    const hosts: string[] = [];
    for (const domain of domains) {
        if (domain.startsWith('pixeldra.in')) {
            hosts.push('pixeldra\\.in');
        } else {
            hosts.push(domain.replace(/\./g, '\\.'));
        }
    }
    hosts.push('pixeldrain\\.eu\\.cc');
    return `(?:${Array.from(new Set(hosts)).join('|')})`;
}

export function applyFacts(facts: ExtractedFacts, mpvDir: string): string[] {
    const changed: string[] = [];

    if (facts.bunkr?.album_domains?.length) {
        const body = [
            `export const MAIN_BUNKR_DOMAIN = '${facts.bunkr.main_domain}';`,
            tsSet('BUNKR_ALBUM_DOMAINS', facts.bunkr.album_domains),
            tsSet('DEAD_BUNKR_DOMAINS', facts.bunkr.dead_domains),
        ].join('\n');
        for (const name of ['bunkr.ts', 'folder.ts']) {
            const p = join(mpvDir, 'helpers', 'resolvers', name);
            if (!isFile(p)) continue;
            const res = subBlock(readText(p), 'bunkr', SOURCES.bunkr[0], body);
            if (res.changed) {
                writeFileSync(p, res.newText, 'utf8');
                changed.push(`helpers/resolvers/${name}`);
            }
        }
    }

    if (facts.saint?.domains?.length) {
        const p = join(mpvDir, 'helpers', 'resolvers', 'turbocr.ts');
        if (isFile(p)) {
            const res = subBlock(
                readText(p),
                'saint',
                SOURCES.saint[0],
                tsSet('SUPPORTED_DOMAINS', facts.saint.domains),
            );
            if (res.changed) {
                writeFileSync(p, res.newText, 'utf8');
                changed.push('helpers/resolvers/turbocr.ts');
            }
        }
    }

    if (facts.dood?.domains?.length) {
        const p = join(mpvDir, 'helpers', 'resolvers', 'dood.ts');
        if (isFile(p)) {
            const res = subBlock(readText(p), 'dood', SOURCES.dood[0], tsSet('SUPPORTED_DOMAINS', facts.dood.domains));
            if (res.changed) {
                writeFileSync(p, res.newText, 'utf8');
                changed.push('helpers/resolvers/dood.ts');
            }
        }
    }

    if (facts.pixeldrain?.domains?.length) {
        const p = join(mpvDir, 'helpers', 'resolvers', 'folder.ts');
        if (isFile(p)) {
            const pattern = pixeldrainRegex(facts.pixeldrain.domains);
            const escaped = pattern.replace(/\\/g, '\\\\');
            const body = `// eu.cc is this setup's own 6 GB-limit mirror, not a JDownloader domain\nexport const PIXELDRAIN_DOMAINS_RE =\n    '${escaped}';`;
            const res = subBlock(readText(p), 'pixeldrain', SOURCES.pixeldrain[0], body);
            if (res.changed) {
                writeFileSync(p, res.newText, 'utf8');
                changed.push('helpers/resolvers/folder.ts');
            }
        }
    }

    if (facts.alldebrid?.api_base) {
        const p = join(mpvDir, 'helpers', 'resolvers', 'alldebrid.ts');
        if (isFile(p)) {
            const body = `export const ALLDEBRID_API_BASE = '${facts.alldebrid.api_base}';`;
            const res = subBlock(readText(p), 'alldebrid', SOURCES.alldebrid[0], body);
            if (res.changed) {
                writeFileSync(p, res.newText, 'utf8');
                changed.push('helpers/resolvers/alldebrid.ts');
            }
        }
    }

    if (facts.lulustream?.domains?.length) {
        const p = join(mpvDir, 'helpers', 'resolvers', 'lulustream.ts');
        if (isFile(p)) {
            const body = [
                tsSet('SUPPORTED_DOMAINS', facts.lulustream.domains),
                tsSet('DEAD_DOMAINS', facts.lulustream.dead_domains ?? []),
            ].join('\n');
            const res = subBlock(readText(p), 'lulustream', SOURCES.lulustream[0], body);
            if (res.changed) {
                writeFileSync(p, res.newText, 'utf8');
                changed.push('helpers/resolvers/lulustream.ts');
            }
        }
    }

    return sortedUnique(changed);
}

function extractTsSetStrings(text: string, constName: string): Set<string> {
    const m = new RegExp(`${constName}\\s*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`).exec(text);
    if (!m) return new Set();
    return new Set(Array.from(m[1].matchAll(/'([^']+)'/g), (x) => x[1]));
}

export function report(facts: ExtractedFacts, mpvDir: string): string[] {
    const problems: string[] = [];

    const bunkrPath = join(mpvDir, 'helpers', 'resolvers', 'bunkr.ts');
    if (isFile(bunkrPath) && facts.bunkr) {
        const text = readText(bunkrPath);
        const mainM = /MAIN_BUNKR_DOMAIN = '([^']+)'/.exec(text);
        if (mainM && facts.bunkr.main_domain && mainM[1] !== facts.bunkr.main_domain) {
            problems.push(`bunkr: helper main domain '${mainM[1]}' != JD '${facts.bunkr.main_domain}'`);
        }
        const have = extractTsSetStrings(text, 'BUNKR_ALBUM_DOMAINS');
        const want = new Set(facts.bunkr.album_domains ?? []);
        const missing = Array.from(want)
            .filter((d) => !have.has(d))
            .sort();
        const extra = Array.from(have)
            .filter((d) => !want.has(d))
            .sort();
        if (missing.length > 0)
            problems.push(`bunkr: ${missing.length} JD album domain(s) missing (${missing.slice(0, 5).join(', ')}…)`);
        if (extra.length > 0)
            problems.push(`bunkr: ${extra.length} local domain(s) not in JD (${extra.slice(0, 5).join(', ')}…)`);
    }

    const turPath = join(mpvDir, 'helpers', 'resolvers', 'turbocr.ts');
    if (isFile(turPath) && facts.saint?.domains?.length) {
        const have = extractTsSetStrings(readText(turPath), 'SUPPORTED_DOMAINS');
        const missing = facts.saint.domains.filter((d) => !have.has(d));
        if (missing.length > 0) problems.push(`saint: JD domain(s) missing (${missing.join(', ')})`);
    }

    const doodPath = join(mpvDir, 'helpers', 'resolvers', 'dood.ts');
    if (isFile(doodPath) && facts.dood?.domains?.length) {
        const have = extractTsSetStrings(readText(doodPath), 'SUPPORTED_DOMAINS');
        const missing = facts.dood.domains.filter((d) => !have.has(d));
        if (missing.length > 0) problems.push(`dood: JD domain(s) missing (${missing.join(', ')})`);
    }

    const adPath = join(mpvDir, 'helpers', 'resolvers', 'alldebrid.ts');
    if (isFile(adPath) && facts.alldebrid?.api_base) {
        const m = /ALLDEBRID_API_BASE = '([^']+)'/.exec(readText(adPath));
        const configured = m ? m[1] : '';
        if (configured !== facts.alldebrid.api_base) {
            problems.push(`alldebrid: helper api base ${configured || '(missing)'} != JD ${facts.alldebrid.api_base}`);
        }
    }

    return problems;
}

export function pullMirror(mirror: string): [boolean, string] {
    if (!existsSync(join(mirror, '.git'))) return [false, 'not a git checkout'];
    const done = spawnSync(
        'git',
        ['-c', 'rebase.autoStash=true', 'pull', '--rebase', '--autostash', '--ff', '--quiet'],
        {
            cwd: mirror,
            encoding: 'utf8',
            timeout: 300_000,
        },
    );
    if (done.status !== 0) {
        const lines = (done.stderr || done.stdout || '').trim().split(/\r?\n/);
        return [false, lines[lines.length - 1] || 'git pull failed'];
    }
    const head = spawnSync('git', ['log', '-1', '--oneline'], { cwd: mirror, encoding: 'utf8' });
    return [true, (head.stdout || '').trim()];
}

function main(argv: string[]): number {
    let mirror = process.env.JD_MIRROR || DEFAULT_MIRROR;
    let mpvDir = process.env.MPV_HOME_DIR || DEFAULT_MPV;
    let check = false;
    let apply = false;
    let pull = false;
    let asJson = false;
    let buildCatalog = false;
    let doAudit = false;
    let listMd: string | undefined;

    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--check') check = true;
        else if (a === '--apply') apply = true;
        else if (a === '--pull') pull = true;
        else if (a === '--json') asJson = true;
        else if (a === '--build-catalog') buildCatalog = true;
        else if (a === '--audit-coverage') doAudit = true;
        else if (a === '--list-md' && argv[i + 1]) listMd = argv[++i];
        else if (a === '--mirror' && argv[i + 1]) mirror = argv[++i];
        else if (a === '--mpv' && argv[i + 1]) mpvDir = argv[++i];
    }

    if (doAudit && !buildCatalog && !apply && !check) {
        const audit = auditCoverage(mpvDir);
        console.log(JSON.stringify(audit, null, 2));
        return 0;
    }

    if (!check && !apply && !buildCatalog) check = true;

    const result: Record<string, unknown> = {
        mirror,
        pulled: null,
        applied: [] as string[],
        drift: [] as string[],
        errors: [] as string[],
    };
    const pluginsDir = join(mirror, PLUGINS);
    if (!isDir(pluginsDir)) {
        const err = `mirror not found at ${pluginsDir}`;
        (result.errors as string[]).push(err);
        console.log(asJson ? JSON.stringify(result, null, 2) : err);
        return 2;
    }

    if (pull) {
        const [ok, detail] = pullMirror(mirror);
        result.pulled = { ok, detail };
    }

    if (buildCatalog || (apply && existsSync(join(mpvDir, 'helpers', 'generated', 'jd_target_list.json')))) {
        const built = buildCatalogAndRegistry(mirror, mpvDir, listMd);
        result.coverage = built.audit;
        if (!asJson && buildCatalog) {
            console.log(
                `jd_catalog: ${built.audit.eligible_implemented}/${built.audit.eligible_total} eligible implemented ` +
                    `(${built.audit.already_implemented} existing, ${built.audit.excluded} excluded, ` +
                    `${built.audit.hoster_domains_active} hoster domains, ${built.audit.decrypter_domains_active} decrypter domains)`,
            );
        }
        if (buildCatalog && !check && !apply) {
            if (asJson) console.log(JSON.stringify(result, null, 2));
            return 0;
        }
    }

    const facts = extractFacts(mirror);
    let drift = report(facts, mpvDir);
    let applied: string[] = [];

    if (apply) {
        applied = applyFacts(facts, mpvDir);
        if (applied.length > 0) drift = report(extractFacts(mirror), mpvDir);
    }

    if (doAudit) {
        result.coverage = auditCoverage(mpvDir);
    }

    result.applied = applied;
    result.drift = drift;
    const { sources: _s, ...restFacts } = facts;
    result.facts = restFacts;

    if (asJson) {
        console.log(JSON.stringify(result, null, 2));
    } else {
        const head = `jd_sync: ${pull ? 'upstream pulled, ' : ''}`;
        console.log(`${head}${drift.length} drift item(s), ${applied.length} file(s) updated`);
        for (const item of drift) console.log(`  DRIFT  ${item}`);
        for (const item of applied) console.log(`  WROTE  ${item}`);
    }

    return drift.length > 0 && !apply ? 1 : 0;
}

if (import.meta.main) {
    process.exit(main(process.argv.slice(2)));
}
