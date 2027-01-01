import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { type CallExpression, type Node, traverseFast } from '@babel/types';
import { parse as parseLua } from 'luaparse';
import * as schema from './schema.ts';
import { parseTypeScript } from './source_checks.ts';

function requireValid(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function calls(node: Node, name: string) {
    const found: CallExpression[] = [];
    traverseFast(node, (child) => {
        if (child.type === 'CallExpression' && child.callee.type === 'Identifier' && child.callee.name === name)
            found.push(child);
    });
    return found;
}

function positive(node: Node | null | undefined) {
    return node?.type === 'NumericLiteral' && Number.isFinite(node.value) && node.value > 0;
}

function checkDirectCli(file: string, program: ReturnType<typeof parseTypeScript>['program']) {
    const entryPoints = new Set<Node>();
    traverseFast(program, (node) => {
        if (node.type !== 'MemberExpression' || node.object.type !== 'MetaProperty') return;
        const key = node.property;
        if (
            (!node.computed && key.type === 'Identifier' && key.name === 'main') ||
            (key.type === 'StringLiteral' && key.value === 'main')
        )
            entryPoints.add(node);
    });
    for (const entry of program.body) {
        if (entry.type !== 'IfStatement' || !entryPoints.delete(entry.test)) continue;
        const cli = entry.consequent;
        const guarded = new Set<Node>();
        for (const wrapper of calls(cli, 'runWithDeadline')) {
            const [callback, seconds] = wrapper.arguments;
            if (
                callback?.type === 'ArrowFunctionExpression' &&
                seconds?.type === 'Identifier' &&
                seconds.name === 'deadlineSec'
            ) {
                guarded.add(callback.body);
            }
        }
        const imported = program.body.some(
            (s) =>
                s.type === 'ImportDeclaration' &&
                s.source.value === '../../lib/deadline.ts' &&
                s.specifiers.some(
                    (p) =>
                        p.type === 'ImportSpecifier' &&
                        p.imported.type === 'Identifier' &&
                        p.imported.name === 'runWithDeadline' &&
                        p.local.name === p.imported.name,
                ),
        );
        const targets = [...calls(cli, 'resolveUrl'), ...calls(cli, 'resolve'), ...calls(cli, 'crawl')];
        requireValid(
            imported && targets.length > 0 && targets.every((target) => guarded.has(target)),
            `${file}: direct CLI must use runWithDeadline`,
        );
    }
    requireValid(entryPoints.size === 0, `${file}: direct CLI must use a top-level if (import.meta.main) guard`);
}

function checkDispatch(program: Node) {
    for (const [command, method, kind] of [
        ['jd', 'resolveJdHoster', 'hoster'],
        ['jd-crawl', 'resolveJdDecrypter', 'decrypter'],
    ] as const) {
        const message = `helpers/resolver_main.ts: ${command} must call ${method} inside runWithDeadline`;
        const targets = calls(program, method);
        let guarded = false;
        traverseFast(program, (node) => {
            if (node.type !== 'IfStatement' || node.consequent.type !== 'BlockStatement') return;
            const test = node.test;
            if (
                test.type !== 'BinaryExpression' ||
                test.operator !== '===' ||
                test.right.type !== 'StringLiteral' ||
                test.right.value !== command
            )
                return;
            const arg = test.left;
            requireValid(
                arg.type === 'MemberExpression' &&
                    arg.object.type === 'Identifier' &&
                    arg.object.name === 'argv' &&
                    arg.property.type === 'NumericLiteral' &&
                    arg.property.value === 0 &&
                    !guarded,
                message,
            );
            const bindings = new Map<string, string>();
            let validSeconds = false;
            for (const statement of node.consequent.body) {
                if (statement.type !== 'VariableDeclaration') continue;
                for (const { id, init } of statement.declarations) {
                    if (
                        id.type === 'ObjectPattern' &&
                        init?.type === 'AwaitExpression' &&
                        init.argument.type === 'CallExpression' &&
                        init.argument.callee.type === 'Import'
                    ) {
                        const source = init.argument.arguments[0];
                        if (source?.type !== 'StringLiteral') continue;
                        for (const prop of id.properties) {
                            if (prop.type === 'ObjectProperty' && prop.shorthand && prop.key.type === 'Identifier')
                                bindings.set(prop.key.name, source.value);
                        }
                    }
                    if (
                        id.type === 'Identifier' &&
                        id.name === 'sec' &&
                        init?.type === 'LogicalExpression' &&
                        init.operator === '??' &&
                        init.left.type === 'AwaitExpression'
                    ) {
                        const lookup = calls(init.left, 'pluginDeadlineSec')[0];
                        const key = lookup?.arguments[0];
                        validSeconds =
                            lookup === init.left.argument &&
                            key?.type === 'StringLiteral' &&
                            key.value === kind &&
                            positive(init.right);
                    }
                    if (init?.type !== 'AwaitExpression' || init.argument.type !== 'CallExpression') continue;
                    const wrapper = init.argument;
                    if (wrapper.callee.type !== 'Identifier' || wrapper.callee.name !== 'runWithDeadline') continue;
                    const [callback, seconds] = wrapper.arguments;
                    guarded =
                        bindings.get('runWithDeadline') === './lib/deadline.ts' &&
                        bindings.get(method) === './lib/chain.ts' &&
                        bindings.get('pluginDeadlineSec') === './lib/chain.ts' &&
                        validSeconds &&
                        seconds?.type === 'Identifier' &&
                        seconds.name === 'sec' &&
                        callback?.type === 'ArrowFunctionExpression' &&
                        targets.length === 1 &&
                        callback.body === targets[0];
                }
            }
        });
        requireValid(guarded, message);
    }
}

function checkLegacy(file: string, program: Node) {
    const message = `${file}: expected cli with runWithDeadline from ../lib/deadline.ts`;
    requireValid(
        program.type === 'Program' &&
            program.body.some(
                (s) =>
                    s.type === 'ImportDeclaration' &&
                    s.source.value === '../lib/deadline.ts' &&
                    s.importKind !== 'type' &&
                    s.specifiers.some(
                        (p) =>
                            p.type === 'ImportSpecifier' &&
                            p.importKind !== 'type' &&
                            p.local.name === 'runWithDeadline' &&
                            p.imported.type === 'Identifier' &&
                            p.imported.name === p.local.name,
                    ),
            ),
        message,
    );
    const functions = new Map<string, Node>();
    for (const s of program.body) {
        if (s.type === 'ExportNamedDeclaration' && s.declaration?.type === 'FunctionDeclaration' && s.declaration.id)
            functions.set(s.declaration.id.name, s.declaration.body);
    }
    const cli = functions.get('cli');
    const resolve = functions.get('resolve');
    const [wrapper] = calls(program, 'runWithDeadline');
    const [target] = calls(program, 'resolve');
    requireValid(
        cli &&
            resolve &&
            target &&
            wrapper &&
            calls(program, 'resolve').length === 1 &&
            positive(wrapper.arguments[1]) &&
            calls(program, 'cli').length > 0,
        message,
    );
    const callback = wrapper.arguments[0];
    if (callback?.type === 'ArrowFunctionExpression') {
        requireValid(callback.body === target && calls(cli, 'runWithDeadline').includes(wrapper), message);
    } else {
        requireValid(
            callback?.type === 'Identifier' &&
                calls(cli, 'resolve').includes(target) &&
                calls(resolve, 'runWithDeadline').includes(wrapper) &&
                resolve.type === 'BlockStatement' &&
                resolve.body.some(
                    (s) =>
                        s.type === 'VariableDeclaration' &&
                        s.declarations.some(
                            (d) =>
                                d.id.type === 'Identifier' &&
                                d.id.name === callback.name &&
                                d.init?.type === 'ArrowFunctionExpression',
                        ),
                ),
            message,
        );
    }
}

function audit(root: string) {
    const read = (file: string) => readFileSync(join(root, file), 'utf8');
    const parse = (file: string) => parseTypeScript(read(file)).program;
    const catalog: unknown = schema.parse(read('helpers/generated/jd_catalog.json'));
    requireValid(record(catalog), 'Invalid JD catalog');
    const modules = new Map<string, Set<string>>();
    function exportsOf(file: string): Set<string> {
        const cached = modules.get(file);
        if (cached) return cached;
        const names = new Set<string>();
        modules.set(file, names);
        const program = parse(file);
        if (file === 'helpers/resolver_main.ts') checkDispatch(program);
        if (file.startsWith('helpers/resolvers/')) checkLegacy(file, program);
        if (file.startsWith('helpers/plugins/')) checkDirectCli(file, program);
        traverseFast(program, (node) => {
            const source =
                node.type === 'ImportDeclaration' ||
                node.type === 'ExportNamedDeclaration' ||
                node.type === 'ExportAllDeclaration'
                    ? node.source
                    : node.type === 'CallExpression' && node.callee.type === 'Import'
                      ? node.arguments[0]
                      : null;
            if (node.type === 'CallExpression' && node.callee.type === 'Import') {
                requireValid(source?.type === 'StringLiteral', `${file}: unverifiable dynamic import`);
            }
            if (source?.type === 'StringLiteral' && source.value.startsWith('.')) {
                if (file === 'helpers/resolver_main.ts') {
                    requireValid(
                        !posix.join(posix.dirname(file), source.value).startsWith('helpers/resolvers/'),
                        'Register playback through jd or jd-crawl',
                    );
                }
                requireValid(
                    statSync(join(root, posix.dirname(file), source.value), { throwIfNoEntry: false })?.isFile(),
                    `${file}: missing module ${source.value}`,
                );
            }
        });
        for (const statement of program.body) {
            if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') continue;
            const decl = statement.declaration;
            if (decl?.type === 'FunctionDeclaration' && decl.id) names.add(decl.id.name);
            if (decl?.type === 'VariableDeclaration') {
                for (const { id, init } of decl.declarations) {
                    if (id.type !== 'Identifier') continue;
                    if (id.name === 'deadlineSec') requireValid(positive(init), `${file}: invalid deadlineSec`);
                    if (init?.type === 'ArrowFunctionExpression' || init?.type === 'FunctionExpression')
                        names.add(id.name);
                }
            }
            if (statement.source) {
                for (const spec of statement.specifiers) {
                    if (
                        spec.type === 'ExportSpecifier' &&
                        spec.exportKind !== 'type' &&
                        spec.exported.type === 'Identifier' &&
                        exportsOf(posix.join(posix.dirname(file), statement.source.value)).has(spec.local.name)
                    )
                        names.add(spec.exported.name);
                }
            }
        }
        return names;
    }
    exportsOf('helpers/resolver_main.ts');
    const routes = new Map<string, Set<string>>();
    const registry = parseLua(read('script-modules/jd_registry.lua'), { luaVersion: 'LuaJIT' });
    for (const [command, kind, field, map] of [
        ['jd', 'hoster', 'domainToHoster', 'HOST_MAP'],
        ['jd-crawl', 'decrypter', 'domainToDecrypter', 'FOLDER_HOST_MAP'],
    ] as const) {
        const ids = new Set<string>();
        routes.set(command, ids);
        const entries = catalog[`${kind}s`];
        const domains = catalog[field];
        requireValid(record(entries) && record(domains) && Object.keys(entries).length, `Invalid JD ${kind} catalog`);
        const dir = `helpers/plugins/${kind}s`;
        const method = kind === 'hoster' ? 'resolve' : 'crawl';
        function register(id: string, file: string) {
            requireValid(exportsOf(file).has(method), `${file}: missing ${method} for ${id}`);
            ids.add(id);
        }
        for (const [id, entry] of Object.entries(entries)) {
            const message = `Invalid JD ${kind} registration: ${id}`;
            requireValid(/^\w+$/.test(id) && record(entry), message);
            const { id: registeredId, kind: registeredKind, implemented, engine, modulePath } = entry;
            requireValid(registeredId === id && registeredKind === kind && typeof implemented === 'boolean', message);
            if (!implemented) continue;
            requireValid(typeof engine === 'string' && /^\w+$/.test(engine), message);
            if (engine === 'standalone') {
                const file = `${dir}/${id}.ts`;
                requireValid(modulePath === file || modulePath === file.replace(/^helpers\//, ''), message);
                register(id, file);
            } else register(id, `helpers/engines/${engine}.ts`);
        }
        for (const name of readdirSync(join(root, dir))) {
            if (!name.endsWith('.ts')) continue;
            const id = name.slice(0, -3);
            if (!Object.hasOwn(entries, id)) {
                requireValid(/^\w+$/.test(id), `Invalid plugin id: ${id}`);
                register(id, posix.join(dir, name));
            }
        }
        const seen = new Set<string>();
        for (const s of registry.body) {
            if (s.type !== 'AssignmentStatement') continue;
            const key = s.variables[0];
            if (key?.type !== 'MemberExpression' || key.identifier.name !== map) continue;
            const table = s.init[0];
            requireValid(table?.type === 'TableConstructorExpression', `Invalid registry ${map}`);
            for (const pair of table.fields) {
                requireValid(
                    pair.type === 'TableKey' &&
                        pair.key.type === 'StringLiteral' &&
                        pair.value.type === 'StringLiteral',
                    `Invalid registry entry in ${map}`,
                );
                const host = pair.key.raw.slice(1, -1);
                const id = pair.value.raw.slice(1, -1);
                requireValid(
                    !seen.has(host) && domains[host] === id && Object.hasOwn(entries, id) && ids.has(id),
                    `Invalid ${map} registration: ${host} -> ${id}`,
                );
                seen.add(host);
            }
        }
        requireValid(
            seen.size && seen.size === Object.keys(domains).length,
            `JD registry ${map} differs from ${field}`,
        );
    }
    const staticRoutes = new Set<string>();
    const dynamicRoutes = new Set<string>();
    let hasMain = false;
    parseLua(read('scripts/resolvers.lua'), {
        luaVersion: 'LuaJIT',
        onCreateNode(node) {
            if (node.type === 'StringLiteral' && node.raw.slice(1, -1) === '~~/helpers/resolver_main.ts')
                hasMain = true;
            if (node.type !== 'CallExpression' || node.base.type !== 'Identifier' || node.base.name !== 'call_helper')
                return;
            const [site, plugin] = node.arguments;
            const command = site?.type === 'StringLiteral' ? site.raw.slice(1, -1) : '';
            if (plugin?.type === 'Identifier') dynamicRoutes.add(command);
            const id = plugin?.type === 'StringLiteral' ? plugin.raw.slice(1, -1) : '';
            if (id) staticRoutes.add(`${command}:${id}`);
            requireValid(
                routes.has(command) &&
                    (plugin?.type === 'Identifier'
                        ? plugin.name === (command === 'jd' ? 'jd_plugin_id' : 'jd_crawler_id')
                        : routes.get(command)?.has(id)),
                `scripts/resolvers.lua: invalid call_helper(${command}, ${id})`,
            );
        },
    });
    requireValid(
        hasMain && dynamicRoutes.has('jd') && dynamicRoutes.has('jd-crawl'),
        'scripts/resolvers.lua: missing dynamic JD dispatch',
    );
    const legacy = new Set<string>();
    traverseFast(parse('helpers/test_links.ts'), (node) => {
        if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || node.id.name !== 'PLUGIN_ARGS')
            return;
        const init = node.init?.type === 'TSSatisfiesExpression' ? node.init.expression : node.init;
        requireValid(init?.type === 'ObjectExpression', 'Invalid PLUGIN_ARGS');
        for (const prop of init.properties) {
            requireValid(
                prop.type === 'ObjectProperty' &&
                    prop.key.type === 'Identifier' &&
                    prop.value.type === 'ArrayExpression',
                'Invalid PLUGIN_ARGS registration',
            );
            const [command, id] = prop.value.elements;
            requireValid(
                command?.type === 'StringLiteral' &&
                    id?.type === 'StringLiteral' &&
                    staticRoutes.has(`${command.value}:${id.value}`),
                `Invalid PLUGIN_ARGS route for ${prop.key.name}`,
            );
            requireValid(!legacy.has(prop.key.name), `Duplicate PLUGIN_ARGS entry: ${prop.key.name}`);
            legacy.add(prop.key.name);
        }
    });
    for (const file of readdirSync(join(root, 'helpers/resolvers'))) {
        if (!file.endsWith('.ts')) continue;
        const path = posix.join('helpers/resolvers', file);
        requireValid(legacy.delete(file.slice(0, -3)), `${path}: missing JD registration in PLUGIN_ARGS`);
        exportsOf(path);
    }
    requireValid(!legacy.size, `Missing legacy modules: ${[...legacy].join(', ')}`);
}

export function checkResolvers(root: string): number {
    try {
        audit(root);
        return 0;
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        return 1;
    }
}
