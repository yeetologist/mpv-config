import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as schema from './schema.ts';

const argument = schema.object({
    type: schema.union([schema.text, schema.array(schema.text)]),
    required: schema.optional(schema.boolean),
});
type Argument = schema.Input<typeof argument>;
const library = schema.object({
    globals: schema.dictionary(schema.object({ args: schema.optional(schema.array(argument)) })),
});

const returns = new Map(
    Object.entries({
        'assdraw.ass_new': 'MpvAss',
        create_osd_overlay: 'MpvOverlay',
        'utils.subprocess': 'MpvProcess',
        'utils.file_info': 'table|nil, string|nil',
        'utils.parse_json': 'any, string|nil, string|nil',
        command_native: 'any, string|nil',
        get_property_native: 'any, string|nil',
        get_property: 'string|nil',
        get_property_osd: 'string|nil',
        get_property_number: 'number|nil',
        get_property_bool: 'boolean|nil',
        get_time: 'number',
        get_script_name: 'string',
        get_script_directory: 'string|nil',
        get_mouse_pos: 'number, number',
        get_osd_size: 'number, number, number',
        add_timeout: 'MpvTimer',
        add_periodic_timer: 'MpvTimer',
        command_native_async: 'number|nil',
        find_config_file: 'string|nil',
        format_time: 'string',
        'utils.getpid': 'integer',
        'utils.join_path': 'string',
        'utils.split_path': 'string, string',
        'utils.to_string': 'string',
        'utils.getcwd': 'string|nil',
        'utils.readdir': 'string[]|nil, string|nil',
        'utils.format_json': 'string|nil, string|nil',
    }),
);

function argumentType(name: string, index: number, arg: Argument) {
    if ((name === 'add_key_binding' || name === 'add_forced_key_binding') && index < 2)
        return index === 0 ? 'string|nil' : 'string|function|nil';
    if (name === 'observe_property' && index === 1) return '"string"|"bool"|"number"|"native"|"none"|nil';
    if (Array.isArray(arg.type)) return arg.type.map((s) => JSON.stringify(s)).join('|');
    return arg.type === 'bool' ? 'boolean' : arg.type;
}

export function writeLuaConfig(root: string, dir: string) {
    const lib = join(dir, 'library');
    mkdirSync(join(lib, 'mp'), { recursive: true });
    const { globals } = schema.read(Bun.YAML.parse(readFileSync(join(root, 'mpv.yml'), 'utf8')), library);
    const lines = [
        '---@meta',
        '---@class MpvTimer',
        '---@field timeout number',
        ...['kill', 'stop', 'resume', 'is_enabled'].map(
            (m) => `---@field ${m} fun(self:MpvTimer)${m === 'is_enabled' ? ':boolean' : ''}`,
        ),
        'local timer = {}',
        '---@class MpvProcess',
        '---@field stdout string',
        '---@field error? string',
        '---@field error_string? string',
        '---@field status integer',
        'local processResult = {}',
        '---@class MpvOverlay',
        '---@field res_x number',
        '---@field res_y number',
        '---@field z number',
        '---@field data string',
        '---@field update fun(self:MpvOverlay)',
        '---@field remove fun(self:MpvOverlay)',
        'local overlay = {}',
        '---@class MpvAss',
        '---@field text string',
        ...Object.entries({
            append: 'text:string',
            new_event: '',
            pos: 'x:number,y:number',
            an: 'alignment:number',
            draw_start: '',
            draw_stop: '',
            rect_cw: 'x1:number,y1:number,x2:number,y2:number',
            rect_ccw: 'x1:number,y1:number,x2:number,y2:number',
            round_rect_cw: 'x1:number,y1:number,x2:number,y2:number,r:number,r2?:number',
            move_to: 'x:number,y:number',
            line_to: 'x:number,y:number',
            merge: 'other:MpvAss',
        }).map(([method, args]) => `---@field ${method} fun(self:MpvAss${args ? `,${args}` : ''})`),
        'local ass = {}',
        '---@class (exact) MpvApi',
        'mp = {}',
    ];
    const modules = new Set<string>();
    for (const [key, spec] of Object.entries(globals)) {
        if (!key.startsWith('mp.')) continue;
        if (!/^mp\.([a-z_]+\.)?[a-z_]+$/.test(key) || !Array.isArray(spec.args))
            throw new Error(`Invalid mpv signature: ${key}`);
        const name = key.slice(3);
        const module = name.split('.')[0];
        if (module && name.includes('.') && !modules.has(module)) {
            modules.add(module);
            lines.push(`---@class (exact) MpvApi_${module}`);
            lines.push(`mp.${module} = {}`);
            writeFileSync(join(lib, 'mp', `${module}.lua`), `---@meta\nreturn mp.${module}\n`);
        }
        if (['get_property', 'get_property_number', 'get_property_bool', 'get_property_osd'].includes(name)) {
            const t = returns.get(name)?.split('|')[0];
            lines.push(`---@overload fun(name:string,default:${t}):${t}`);
        }
        const args = spec.args.map((arg, i) => {
            if (arg.type === '...') {
                lines.push('---@vararg any');
                return '...';
            }
            const id = `arg${i}`;
            lines.push(`---@param ${id}${arg.required === false ? '?' : ''} ${argumentType(name, i, arg)}`);
            return id;
        });
        const result = returns.get(name);
        if (result) lines.push(`---@return ${result}`);
        lines.push(`function ${key}(${args.join(',')}) end`);
    }
    lines.push('return mp');
    writeFileSync(join(lib, 'mp.lua'), lines.join('\n'));
    const config = schema.read(
        schema.parse(readFileSync(join(root, '.luarc.json'), 'utf8')),
        schema.dictionary(schema.unknown),
    );
    const path = join(dir, 'config.json');
    writeFileSync(path, JSON.stringify({ ...config, 'workspace.library': [lib] }));
    return path;
}
