local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")

local o = require("modules.options")
local g = require("modules.globals")
local fb_utils = require("modules.utils")
local ass = require("modules.ass")
local directory_movement = require("modules.navigation.directory-movement")
local scanning = require("modules.navigation.scanning")
local controls = require("modules.controls")

local fb = setmetatable({}, { __index = setmetatable({}, { __index = fb_utils }) })
package.loaded["file-browser"] = setmetatable({}, { __index = fb })

fb.redraw = ass.update_ass
fb.browse_directory = controls.browse_directory

function fb.rescan()
    return scanning.rescan()
end

function fb.rescan_await()
    local co = scanning.rescan(nil, fb_utils.coroutine.callback())
    coroutine.yield()
    return co
end

function fb.clear_cache(directories)
    if directories then
        mp.commandv("script-message-to", mp.get_script_name(), "cache/clear", utils.format_json(directories))
    else
        mp.commandv("script-message-to", mp.get_script_name(), "cache/clear")
    end
end

function fb.parse_directory(directory, parse_state)
    if not parse_state then
        parse_state = { source = "addon" }
    elseif not parse_state.source then
        parse_state.source = "addon"
    end
    return scanning.scan_directory(directory, parse_state)
end

function fb.register_parseable_extension(ext)
    g.parseable_extensions[string.lower(ext)] = true
end

function fb.remove_parseable_extension(ext)
    g.parseable_extensions[string.lower(ext)] = nil
end

function fb.add_default_extension(ext)
    table.insert(g.compatible_file_extensions, ext)
end

function fb.insert_root_item(item, pos)
    msg.debug("adding item to root", item.label or item.name, pos)
    item.ass = item.ass or fb.ass_escape(item.label or item.name)
    item.type = "dir"
    table.insert(g.root, pos or (#g.root + 1), item)
end

function fb.register_path_substitution(pattern, replacement)
    if not replacement then
        g.path_substitutions[pattern] = nil
        return pattern
    end

    g.path_substitutions[pattern] = replacement
    msg.verbose("registering path substitution", pattern, replacement)

    directory_movement.set_current_file(g.current_file.original_path)
    return pattern
end

function fb.register_directory_mapping(directory, mapping, pattern)
    if not pattern then
        mapping = "^" .. fb_utils.pattern_escape(mapping)
    end
    return fb.register_path_substitution(mapping, directory)
end

function fb.register_root_item(item, priority)
    msg.verbose("registering root item:", utils.to_string(item))
    if type(item) == "string" then
        item = { name = item, type = "dir" }
    end

    if
        fb.list.some(g.root, function(r)
            return fb.get_full_path(r, "") == fb.get_full_path(item, "")
        end)
    then
        return false
    end

    local priorities = {}

    priorities[item] = priority
    for i, v in ipairs(g.root) do
        if (priorities[v] or 100) > (priority or 100) then
            fb.insert_root_item(item, i)
            return true
        end
    end
    fb.insert_root_item(item)
    return true
end

function fb.get_opt(key)
    return o[key]
end

function fb.get_script_opts()
    return fb.copy_table(o)
end
function fb.get_platform()
    return g.PLATFORM
end
function fb.get_extensions()
    return fb.copy_table(g.extensions)
end
function fb.get_sub_extensions()
    return fb.copy_table(g.sub_extensions)
end
function fb.get_audio_extensions()
    return fb.copy_table(g.audio_extensions)
end
function fb.get_parseable_extensions()
    return fb.copy_table(g.parseable_extensions)
end
function fb.get_state()
    return fb.copy_table(g.state)
end
function fb.get_parsers()
    return fb.copy_table(g.parsers)
end
function fb.get_root()
    return fb.copy_table(g.root)
end
function fb.get_directory()
    return g.state.directory
end
function fb.get_list()
    return fb.copy_table(g.state.list)
end
function fb.get_current_file()
    return fb.copy_table(g.current_file)
end
function fb.get_current_parser()
    local parser = g.state.parser
    return parser and parser:get_id()
end
function fb.get_current_parser_keyname()
    local parser = g.state.parser
    return parser and (parser.keybind_name or parser.name)
end
function fb.get_selected_index()
    return g.state.selected
end
function fb.get_selected_item()
    return fb.copy_table(g.state.list[g.state.selected])
end
function fb.get_open_status()
    return not g.state.hidden
end
function fb.get_parse_state(co)
    return g.parse_states[co or coroutine.running() or ""]
end
function fb.get_history()
    return fb.copy_table(g.history.list)
end
function fb.get_history_index()
    return g.history.position
end

function fb.get_dvd_device()
    local dvd_device = mp.get_property("dvd-device")
    if not dvd_device or dvd_device == "" then
        return nil
    end
    return fb_utils.fix_path(dvd_device, true)
end

function fb.set_empty_text(str)
    g.state.empty_text = str
    fb.redraw()
end

function fb.set_selected_index(index)
    if type(index) ~= "number" then
        return false
    end
    if index < 1 then
        index = 1
    end
    if index > #g.state.list then
        index = #g.state.list
    end
    g.state.selected = index
    fb.redraw()
    return index
end

fb.set_history_index = directory_movement.goto_history

return fb
