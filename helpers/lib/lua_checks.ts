import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Expression, type Identifier, type Node, parse, type Statement } from 'luaparse';

function names(list: string) {
    return new Set(list.trim().split(/\s+/));
}
const globals = names(`
_G _ENV _VERSION assert bit bit32 collectgarbage coroutine debug dofile error exit getmetatable io ipairs jit load loadfile
loadstring math module mp mp_event_loop next os package pairs pcall print rawequal rawget rawlen rawset read_options
require select setmetatable string table tonumber tostring type unpack xpcall getfenv setfenv newproxy gcinfo
`);
const api = new Map([
    [
        'mp',
        names(`
ARRAY MAP UNKNOWN_TYPE abort_async_command add_forced_key_binding add_hook add_key_binding add_periodic_timer
add_timeout cancel_timer command command_native command_native_async commandv create_osd_overlay del_property
disable_key_bindings dispatch_events enable_key_bindings enable_messages find_config_file flush_keybindings format_time
get_mouse_pos get_next_timeout get_opt get_osd_margins get_osd_size get_property get_property_bool get_property_native
get_property_number get_property_osd get_script_directory get_script_name get_time get_wakeup_pipe input_define_section
input_disable_section input_enable_section input_set_section_mouse_area keep_running log msg observe_property osd_message
raw_abort_async_command raw_command_native_async raw_hook_add raw_hook_continue raw_observe_property raw_unobserve_property
register_event register_idle register_script_message remove_key_binding request_event script_name set_key_bindings
set_mouse_area set_osd_ass set_property set_property_bool set_property_native set_property_number unobserve_property
unregister_event unregister_idle unregister_script_message wait_event
`),
    ],
    ['mp.msg', names('debug error fatal info log trace verbose warn')],
    ['mp.options', names('read_options')],
    [
        'mp.utils',
        names(`shared_script_property_set file_info format_bytes_humanized format_json format_table get_env_list getcwd getpid join_path parse_json
readdir split_path subprocess subprocess_detached terminal_display_width to_string`),
    ],
    ['mp.assdraw', names('ass_new')],
    ['mp.input', names('get log log_error select set_log terminate')],
]);

const constants = names('mp.ARRAY mp.MAP mp.UNKNOWN_TYPE mp.keep_running mp.script_name');
const requiredArguments = new Map([
    ['mp.observe_property', 3],
    ['mp.add_hook', 3],
    ['mp.register_event', 2],
    ['mp.register_script_message', 2],
    ['mp.add_timeout', 2],
    ['mp.add_periodic_timer', 2],
    ['mp.add_key_binding', 2],
    ['mp.add_forced_key_binding', 2],
    ['mp.command', 1],
    ['mp.commandv', 1],
    ['mp.command_native', 1],
    ['mp.command_native_async', 1],
]);
for (const suffix of ['', '_number', '_bool', '_native']) {
    requiredArguments.set(`mp.get_property${suffix}`, 1);
    requiredArguments.set(`mp.set_property${suffix}`, 2);
}

type Binding = { id: Identifier; used: boolean; alias: string | undefined };

function literal(expr: Expression | undefined) {
    if (expr?.type !== 'StringLiteral') return undefined;
    const width = expr.raw.startsWith('[') ? expr.raw.indexOf('[', 1) + 1 : 1;
    return expr.raw.slice(width, -width);
}

export function luaErrors(file: string, source: string, root?: string) {
    const { body } = parse(source, { luaVersion: 'LuaJIT', locations: true, comments: false });
    const errors: string[] = [];
    function report(node: Node, message: string) {
        errors.push(`${file}:${node.loc?.start.line}:${(node.loc?.start.column ?? 0) + 1}: ${message}`);
    }
    const declared = new Set<string>();
    for (const stmt of body) {
        if (stmt.type === 'FunctionDeclaration' && !stmt.isLocal && stmt.identifier?.type === 'Identifier')
            declared.add(stmt.identifier.name);
    }
    let scope = new Map<string, Binding>();
    const bindings: Binding[] = [];
    function bind(id: Identifier, alias?: string) {
        const binding = { id, used: false, alias };
        scope.set(id.name, binding);
        bindings.push(binding);
    }
    function block(statements: Statement[], setup?: () => void, condition?: Expression) {
        const outer = scope;
        scope = new Map(outer);
        setup?.();
        for (const stmt of statements) visit(stmt);
        if (condition) visit(condition);
        scope = outer;
    }
    function checkGlobal(id: Identifier) {
        if (!scope.has(id.name) && !declared.has(id.name) && !globals.has(id.name))
            report(id, `undefined global ${id.name}`);
    }
    function initializers(expressions: Expression[]) {
        const aliases = expressions.map(visit);
        const last = expressions.at(-1);
        if (
            last?.type === 'CallExpression' &&
            last.base.type === 'Identifier' &&
            last.base.name === 'pcall' &&
            !scope.has('pcall') &&
            !scope.has('require')
        ) {
            const [fn, arg] = last.arguments;
            const name = literal(arg);
            if (fn?.type === 'Identifier' && fn.name === 'require' && name && api.has(name)) aliases.push(name);
        }
        return aliases;
    }

    function visit(n: Statement | Expression): string | undefined {
        switch (n.type) {
            case 'Identifier': {
                const b = scope.get(n.name);
                if (b) {
                    b.used = true;
                    return b.alias;
                }
                checkGlobal(n);
                return n.name === 'mp' ? 'mp' : undefined;
            }
            case 'LocalStatement': {
                const aliases = initializers(n.init);
                for (const [i, id] of n.variables.entries()) bind(id, aliases[i]);
                break;
            }
            case 'AssignmentStatement': {
                const aliases = initializers(n.init);
                for (const [i, id] of n.variables.entries()) {
                    if (id.type === 'Identifier') {
                        const binding = scope.get(id.name);
                        if (binding) binding.alias = aliases[i];
                        else checkGlobal(id);
                    } else visit(id);
                }
                break;
            }
            case 'FunctionDeclaration': {
                const id = n.identifier;
                if (id?.type === 'Identifier') {
                    if (n.isLocal) bind(id);
                    else checkGlobal(id);
                } else if (id) visit(id);
                block(n.body, () => {
                    if (id?.type === 'MemberExpression' && id.indexer === ':')
                        scope.set('self', { id: id.identifier, used: true, alias: undefined });
                    for (const p of n.parameters) if (p.type === 'Identifier') bind(p);
                });
                break;
            }
            case 'IfStatement':
                for (const clause of n.clauses) {
                    if ('condition' in clause) visit(clause.condition);
                    block(clause.body);
                }
                break;
            case 'WhileStatement':
                visit(n.condition);
                block(n.body);
                break;
            case 'RepeatStatement':
                block(n.body, undefined, n.condition);
                break;
            case 'DoStatement':
                block(n.body);
                break;
            case 'ForNumericStatement':
                visit(n.start);
                visit(n.end);
                if (n.step) visit(n.step);
                block(n.body, () => bind(n.variable));
                break;
            case 'ForGenericStatement':
                n.iterators.forEach(visit);
                block(n.body, () => {
                    for (const id of n.variables) bind(id);
                });
                break;
            case 'ReturnStatement':
                n.arguments.forEach(visit);
                break;
            case 'CallStatement':
                visit(n.expression);
                break;
            case 'MemberExpression':
            case 'IndexExpression': {
                const base = visit(n.base);
                if (n.type === 'IndexExpression') visit(n.index);
                const key = n.type === 'IndexExpression' ? literal(n.index) : n.identifier.name;
                if (base && key) {
                    const path = `${base}.${key}`;
                    if (api.get(base)?.has(key) || api.has(path)) return path;
                    report(n, `invalid mpv API ${path}`);
                }
                break;
            }
            case 'CallExpression':
            case 'StringCallExpression':
            case 'TableCallExpression': {
                const target = visit(n.base);
                const args =
                    n.type === 'CallExpression'
                        ? n.arguments
                        : [n.type === 'StringCallExpression' ? n.argument : n.arguments];
                args.forEach(visit);
                if (target) {
                    const last = args.at(-1);
                    const expands = last?.type === 'VarargLiteral' || last?.type.endsWith('CallExpression');
                    if (
                        api.has(target) ||
                        constants.has(target) ||
                        (n.base.type === 'MemberExpression' && n.base.indexer === ':')
                    )
                        report(n, `invalid mpv API call ${target}`);
                    else if (!expands && args.length < (requiredArguments.get(target) ?? 0))
                        report(n, `invalid mpv API call ${target}: too few arguments`);
                }
                if (n.base.type === 'Identifier' && n.base.name === 'require' && !scope.has('require')) {
                    const name = literal(args[0]);
                    if (name && api.has(name)) return name;
                    if (
                        root &&
                        name &&
                        ![
                            'bit',
                            'bit32',
                            'ffi',
                            'jit',
                            'math',
                            'string',
                            'table',
                            'io',
                            'debug',
                            'os',
                            'coroutine',
                            'package',
                        ].includes(name)
                    ) {
                        const dir = file.replaceAll('\\', '/').split('/');
                        const path = `${name.split('.').join('/')}.lua`;
                        const candidates = [join(root, 'script-modules', path)];
                        if (dir[0] === 'scripts' && dir.length > 2 && dir[1])
                            candidates.push(join(root, 'scripts', dir[1], path));
                        if (
                            name === 'file-browser' &&
                            (dir[1] === 'file-browser' || dir[1] === 'file-browser-addons')
                        ) {
                            candidates.push(join(root, 'scripts/file-browser/modules/apis/fb.lua'));
                        }
                        if (!candidates.some((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile()))
                            report(n, `missing Lua module ${name}`);
                    }
                }
                break;
            }
            case 'TableConstructorExpression':
                for (const field of n.fields) {
                    if (field.type === 'TableKey') visit(field.key);
                    visit(field.value);
                }
                break;
            case 'LogicalExpression':
            case 'BinaryExpression':
                visit(n.left);
                visit(n.right);
                break;
            case 'UnaryExpression':
                visit(n.argument);
                break;
        }
        return undefined;
    }
    block(body);
    for (const { id, used } of bindings) if (!used && id.name !== '_') report(id, `unused variable ${id.name}`);
    return errors;
}

export function checkLua(root: string): number {
    const errors: string[] = [];
    for (const file of new Bun.Glob('{scripts,script-modules}/**/*.lua').scanSync({ cwd: root })) {
        try {
            errors.push(...luaErrors(file, readFileSync(join(root, file), 'utf8'), root));
        } catch (error) {
            errors.push(`${file}: ${error instanceof Error ? error.message : error}`);
        }
    }
    for (const message of errors) console.error(message);
    return errors.length ? 1 : 0;
}
