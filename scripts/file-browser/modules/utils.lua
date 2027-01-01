local compat = require("modules.compat")
local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")

local o = require("modules.options")
local g = require("modules.globals")

local input_loaded, input = pcall(require, "mp.input")
local user_input_loaded, user_input = pcall(require, "user-input-module")

local fb_utils = { API_VERSION = g.API_VERSION }

fb_utils.list = {}
fb_utils.coroutine = {}

function fb_utils.list.indexOf(t, item, from_index)
    for i = from_index or 1, #t, 1 do
        if t[i] == item then
            return i
        end
    end
    return -1
end

function fb_utils.list.some(t, fn)
    for i, v in ipairs(t) do
        if fn(v, i, t) then
            return true
        end
    end
    return false
end

function fb_utils.list.map(t, fn)
    local new_t = {}
    for i, v in ipairs(t) do
        new_t[i] = fn(v, i, t)
    end
    return new_t
end

function fb_utils.traceback(errmsg, co)
    if co then
        msg.warn(debug.traceback(co))
    else
        msg.warn(debug.traceback("", 2))
    end
    msg.error(errmsg)
end

function fb_utils.redirect_table(t)
    return setmetatable({}, { __index = t })
end

function fb_utils.set_prototype(t, proto)
    return setmetatable(t, { __index = proto })
end

function fb_utils.coroutine.resume_catch(...)
    local returns = compat.pack(coroutine.resume(...))
    if not returns[1] and returns[2] ~= g.ABORT_ERROR then
        fb_utils.traceback(returns[2], select(1, ...))
    end
    return compat.unpack(returns, 1, returns.n)
end

function fb_utils.coroutine.resume_err(...)
    local success, err = coroutine.resume(...)
    if not success and err ~= g.ABORT_ERROR then
        fb_utils.traceback(err, select(1, ...))
    end
    return success
end

function fb_utils.coroutine.assert(err)
    local co, main = coroutine.running()
    assert(not main and co, err or "error - function must be executed from within a coroutine")
    return co
end

function fb_utils.coroutine.callback(time_limit)
    local co = fb_utils.coroutine.assert("cannot create a coroutine callback for the main thread")
    local timer = time_limit
        and mp.add_timeout(time_limit, function()
            msg.debug("time limit on callback expired")
            fb_utils.coroutine.resume_err(co, false)
        end)

    local function fn(...)
        if timer then
            if not timer:is_enabled() then
                return
            else
                timer:kill()
            end
            return fb_utils.coroutine.resume_err(co, true, ...)
        end
        return fb_utils.coroutine.resume_err(co, ...)
    end
    return fn
end

function fb_utils.coroutine.sleep(n)
    mp.add_timeout(n, fb_utils.coroutine.callback())
    coroutine.yield()
end

function fb_utils.coroutine.queue(fn, ...)
    local co = coroutine.create(fn)
    local args = compat.pack(...)
    mp.add_timeout(0, function()
        fb_utils.coroutine.resume_err(co, compat.unpack(args, 1, args.n))
    end)
    return co
end

function fb_utils.coroutine.run(fn, ...)
    local co = coroutine.create(fn)
    fb_utils.coroutine.resume_err(co, ...)
end

function fb_utils.get_full_path(item, dir)
    if item.path then
        return item.path
    end
    return (dir or g.state.directory) .. item.name
end

function fb_utils.get_new_directory(item, directory)
    if item.path and item.redirect ~= false then
        return item.path, true
    end
    if directory == "" then
        return item.name
    end
    if string.sub(directory, -1) == "/" then
        return directory .. item.name
    end
    return directory .. "/" .. item.name
end

function fb_utils.get_extension(filename, def)
    return string.lower(filename):match("%.([^%./]+)$") or def
end

function fb_utils.get_protocol(filename, def)
    return string.lower(filename):match("^(%a[%w+-.]*)://") or def
end

function fb_utils.ass_escape(str, replace_newline)
    if replace_newline == true then
        replace_newline = "\\\239\187\191n"
    end

    str = string.gsub(str, "[\\{}\n]", {
        ["\\"] = "\\\239\187\191",
        ["{"] = "\\{",
        ["}"] = "\\}",
        ["\n"] = "\239\187\191\\N",
    })

    str = str:gsub("\\N ", "\\N\\h")
    str = str:gsub("^ ", "\\h")

    if replace_newline then
        str = string.gsub(str, "\\N", replace_newline)
    end
    return str
end

function fb_utils.pattern_escape(str)
    return (string.gsub(str, "([%^%$%(%)%%%.%[%]%*%+%-%?])", "%%%1"))
end

function fb_utils.fix_path(str, is_directory)
    if str == "" then
        return str
    end
    if o.normalise_backslash == "yes" or (o.normalise_backslash == "auto" and g.PLATFORM == "windows") then
        str = string.gsub(str, [[\]], [[/]])
    end
    str = str:gsub([[/%./]], [[/]])
    if is_directory and str:sub(-1) ~= "/" then
        str = str .. "/"
    end
    return str
end

function fb_utils.join_path(working, relative)
    return fb_utils.get_protocol(relative) and relative or utils.join_path(working, relative)
end

function fb_utils.absolute_path(path)
    local absolute_path = fb_utils.join_path(mp.get_property("working-directory", ""), path)
    return fb_utils.fix_path(absolute_path)
end

function fb_utils.sort(t)
    local function padnum(n, d)
        return #d > 0 and ("%03d%s%.12f"):format(#n, n, tonumber(d) / (10 ^ #d)) or ("%03d%s"):format(#n, n)
    end

    local tuples = {}
    for i, f in ipairs(t) do
        tuples[i] = { f.type:sub(1, 1) .. (f.label or f.name):lower():gsub("0*(%d+)%.?(%d*)", padnum), f }
    end
    table.sort(tuples, function(a, b)
        return a[1] == b[1] and #b[2] < #a[2] or a[1] < b[1]
    end)
    for i, tuple in ipairs(tuples) do
        t[i] = tuple[2]
    end
    return t
end

function fb_utils.valid_dir(dir)
    if o.filter_dot_dirs == "yes" or o.filter_dot_dirs == "auto" and g.PLATFORM ~= "windows" then
        return string.sub(dir, 1, 1) ~= "."
    end
    return true
end

function fb_utils.valid_file(file)
    if o.filter_dot_files == "yes" or o.filter_dot_files == "auto" and g.PLATFORM ~= "windows" then
        if string.sub(file, 1, 1) == "." then
            return false
        end
    end
    if o.filter_files and not g.extensions[fb_utils.get_extension(file, "")] then
        return false
    end
    return true
end

function fb_utils.parseable_item(item)
    return item.type == "dir" or g.parseable_extensions[fb_utils.get_extension(item.name, "")]
end

function fb_utils.resolve_path_substitution(path)
    if not path then
        return path
    end

    for pattern, substitution in pairs(g.path_substitutions) do
        if string.find(path, pattern) then
            return fb_utils.fix_path((string.gsub(path, pattern, substitution)))
        end
    end

    return path
end

function fb_utils.resolve_directory_mapping(path)
    return fb_utils.resolve_path_substitution(path)
end

function fb_utils.filter(t)
    local max = #t
    local top = 1
    for i = 1, max do
        local temp = t[i]
        t[i] = nil

        if
            (temp.type == "dir" and fb_utils.valid_dir(temp.label or temp.name))
            or (temp.type == "file" and fb_utils.valid_file(temp.label or temp.name))
        then
            t[top] = temp
            top = top + 1
        end
    end
    return t
end

function fb_utils.iterate_opt(str, separators)
    return string.gmatch(str, "([^" .. fb_utils.pattern_escape(separators or o.root_separators) .. "]+)")
end

function fb_utils.sort_keys(t, include_item)
    local keys = {}
    for k in pairs(t) do
        local item = g.state.list[k]
        if not include_item or include_item(item) then
            keys[#keys + 1] = {
                item = item,
                index = k,
            }
        end
    end

    table.sort(keys, function(a, b)
        return a.index < b.index
    end)
    return fb_utils.list.map(keys, function(ref)
        return ref.item
    end)
end

local function get_length(t)
    local i = 1
    while t[i] do
        i = i + 1
    end
    return i - 1
end

local function json_safe_recursive(t)
    if type(t) ~= "table" then
        return t
    end

    local array_length = get_length(t)
    local isarray = array_length > 0

    for key, value in pairs(t) do
        local ktype = type(key)
        local vtype = type(value)

        if
            vtype ~= "userdata"
            and vtype ~= "function"
            and vtype ~= "thread"
            and ((isarray and ktype == "number" and key <= array_length) or (not isarray and ktype == "string"))
        then
            t[key] = json_safe_recursive(t[key])
        elseif key then
            t[key] = nil
            if isarray then
                array_length = get_length(t)
            end
        end
    end
    return t
end

function fb_utils.format_json_safe(t)
    t = json_safe_recursive(fb_utils.copy_table(t))
    local success, result, err = pcall(utils.format_json, t)
    if success then
        return result, err
    else
        return nil, result
    end
end

function fb_utils.evaluate_string(str, chunkname, custom_env, env_defaults)
    local env
    if env_defaults ~= false then
        env = fb_utils.redirect_table(compat.environment)
        env.mp = fb_utils.redirect_table(mp)
        env.msg = fb_utils.redirect_table(msg)
        env.utils = fb_utils.redirect_table(utils)
        env.fb = fb_utils.redirect_table(require("file-browser"))
        env.input = input_loaded and fb_utils.redirect_table(input)
        env.user_input = user_input_loaded and fb_utils.redirect_table(user_input)
        env = fb_utils.set_prototype(custom_env or {}, env)
    else
        env = custom_env or {}
    end

    local chunk, err
    if setfenv then
        chunk, err = loadstring(str, chunkname)
        if chunk then
            setfenv(chunk, env)
        end
    else
        chunk, err = compat.environment.load(str, chunkname, "t", env)
    end
    if not chunk then
        msg.warn("failed to load string:", str)
        msg.error(err)
        chunk = function()
            return nil
        end
    end

    return chunk()
end

local function copy_table_recursive(t, references, depth)
    if type(t) ~= "table" or depth == 0 then
        return t
    end
    if references[t] then
        return references[t]
    end

    local copy = setmetatable({}, { __original = t })
    references[t] = copy

    for key, value in pairs(t) do
        key = copy_table_recursive(key, references, depth - 1)
        copy[key] = copy_table_recursive(value, references, depth - 1)
    end
    return copy
end

function fb_utils.copy_table(t, depth)
    return copy_table_recursive(t, {}, depth or math.huge)
end

fb_utils.code_fns = {
    ["%"] = function()
        return "%"
    end,

    f = function(item, s)
        return item and fb_utils.get_full_path(item, s.directory) or ""
    end,
    n = function(item)
        return item and (item.label or item.name) or ""
    end,
    i = function(item, s)
        local i = fb_utils.list.indexOf(s.list, item)
        if #s.list == 0 then
            return 0
        end
        return ("%0" .. math.ceil(math.log10(#s.list)) .. "d"):format(i ~= -1 and i or 0)
    end,
    j = function(item, s)
        return fb_utils.list.indexOf(s.list, item) ~= -1
                and math.abs(fb_utils.list.indexOf(fb_utils.sort_keys(s.selection), item))
            or 0
    end,
    x = function(_, s)
        return #s.list or 0
    end,
    p = function(_, s)
        return s.directory or ""
    end,
    q = function(_, s)
        return s.directory == "" and "ROOT" or s.directory_label or s.directory or ""
    end,
    d = function(_, s)
        return (s.directory_label or s.directory):match("([^/]+)/?$") or ""
    end,
    r = function(_, s)
        return s.parser.keybind_name or s.parser.name or ""
    end,
}

function fb_utils.get_code_pattern(codes)
    local CUSTOM_KEYBIND_CODES = ""
    for key in pairs(codes) do
        CUSTOM_KEYBIND_CODES = CUSTOM_KEYBIND_CODES .. key:lower() .. key:upper()
    end
    for key in pairs((getmetatable(codes) or {}).__index or {}) do
        CUSTOM_KEYBIND_CODES = CUSTOM_KEYBIND_CODES .. key:lower() .. key:upper()
    end
    return ("%%%%([%s])"):format(fb_utils.pattern_escape(CUSTOM_KEYBIND_CODES))
end

function fb_utils.substitute_codes(str, overrides, item, state, modifier_fn)
    local replacers = overrides and setmetatable(fb_utils.copy_table(overrides), { __index = fb_utils.code_fns })
        or fb_utils.code_fns
    item = item or g.state.list[g.state.selected]
    state = state or g.state

    return (
        string.gsub(str, fb_utils.get_code_pattern(replacers), function(code)
            local result
            local replacer = replacers[code]

            if type(replacer) == "string" then
                result = replacer
            elseif not replacer then
                local lower_fn = replacers[code:lower()]
                if not lower_fn then
                    return
                end
                result = string.format("%q", lower_fn(item, state))
            else
                result = replacer(item, state)
            end

            if result and modifier_fn then
                return modifier_fn(tostring(result), code)
            end
            return result
        end)
    )
end

return fb_utils
