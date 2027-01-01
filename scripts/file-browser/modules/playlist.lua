local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")

local o = require("modules.options")
local g = require("modules.globals")
local fb_utils = require("modules.utils")
local ass = require("modules.ass")
local cursor = require("modules.navigation.cursor")
local controls = require("modules.controls")
local scanning = require("modules.navigation.scanning")
local movement = require("modules.navigation.directory-movement")

local state = g.state

local function get_loadfile_options_arg_index()
    local command_list = mp.get_property_native("command-list", {})
    for _, command in ipairs(command_list) do
        if command.name == "loadfile" then
            for i, arg in ipairs(command.args or {}) do
                if arg.name == "options" then
                    return i
                end
            end
        end
    end

    return 3
end

local LEGACY_LOADFILE_SYNTAX = get_loadfile_options_arg_index() == 3

local function legacy_loadfile_wrapper(file, flag, options)
    if LEGACY_LOADFILE_SYNTAX then
        return mp.command_native({ "loadfile", file, flag, options }) ~= nil
    else
        return mp.command_native({ "loadfile", file, flag, -1, options }) ~= nil
    end
end

local function loadfile(file, opts, mpv_opts)
    if o.substitute_backslash and not fb_utils.get_protocol(file) then
        file = string.gsub(file, "/", "\\")
    end

    if opts.flag == "replace" then
        msg.verbose("Playling file", file)
    else
        msg.verbose("Appending", file, "to the playlist")
    end

    if mpv_opts then
        msg.debug("Settings opts on", file, ":", utils.to_string(mpv_opts))
    end

    if not legacy_loadfile_wrapper(file, opts.flag, mpv_opts) then
        msg.warn(file)
    end
    if opts.flag == "replace" and mp.get_property_bool("pause") then
        mp.set_property_bool("pause", false)
    end

    opts.flag = "append-play"
    opts.items_appended = opts.items_appended + 1
end

local concurrent_loadlist_wrapper

local function concurrent_loadlist_parse(directory, load_opts, prev_dirs, item_t, refs)
    if not refs[item_t] then
        refs[item_t] = {}
    end

    if prev_dirs[directory] then
        return
    end
    prev_dirs[directory] = true

    local list, list_opts = scanning.scan_directory(directory, { source = "loadlist" })
    if list == g.root then
        return
    end

    if list == nil then
        msg.warn("Could not parse", directory, "appending to playlist anyway")
        refs[item_t].recurse = false
        return
    end

    directory = list_opts.directory or directory

    refs[item_t].sublist = list or {}
    refs[list] = { directory = directory }

    if directory == "" then
        return
    end

    for _, item in ipairs(list) do
        if fb_utils.parseable_item(item) then
            fb_utils.coroutine.run(
                concurrent_loadlist_wrapper,
                fb_utils.get_new_directory(item, directory),
                load_opts,
                prev_dirs,
                item,
                refs
            )
        end
    end
    return true
end

function concurrent_loadlist_wrapper(directory, opts, prev_dirs, item, refs)
    while opts.concurrency > o.max_concurrency do
        fb_utils.coroutine.sleep(0.1)
    end
    opts.concurrency = opts.concurrency + 1

    local success = concurrent_loadlist_parse(directory, opts, prev_dirs, item, refs)
    opts.concurrency = opts.concurrency - 1
    if not success then
        refs[item].sublist = {}
    end
    if coroutine.status(opts.co) == "suspended" then
        fb_utils.coroutine.resume_err(opts.co)
    end
end

local function concurrent_loadlist_append(list, load_opts, refs)
    local directory = refs[list].directory

    for _, item in ipairs(list) do
        if
            not g.sub_extensions[fb_utils.get_extension(item.name, "")]
            and not g.audio_extensions[fb_utils.get_extension(item.name, "")]
        then
            while fb_utils.parseable_item(item) and (not refs[item] or not refs[item].sublist) do
                coroutine.yield()
            end

            if fb_utils.parseable_item(item) and refs[item] ~= false then
                concurrent_loadlist_append(refs[item].sublist, load_opts, refs)
            else
                loadfile(fb_utils.get_full_path(item, directory), load_opts, item.mpv_options)
            end
        end
    end
end

local function custom_loadlist_recursive(directory, load_opts, prev_dirs)
    if prev_dirs[directory] then
        return
    end
    prev_dirs[directory] = true

    local list, opts = scanning.scan_directory(directory, { source = "loadlist" })
    if list == g.root then
        return
    end

    if list == nil then
        msg.warn("Could not parse", directory, "appending to playlist anyway")
        loadfile(directory, load_opts)
        return true
    end

    directory = opts.directory or directory
    if directory == "" then
        return
    end

    for _, item in ipairs(list) do
        if
            not g.sub_extensions[fb_utils.get_extension(item.name, "")]
            and not g.audio_extensions[fb_utils.get_extension(item.name, "")]
        then
            if fb_utils.parseable_item(item) then
                custom_loadlist_recursive(fb_utils.get_new_directory(item, directory), load_opts, prev_dirs)
            else
                local path = fb_utils.get_full_path(item, directory)
                loadfile(path, load_opts, item.mpv_options)
            end
        end
    end
end

local function loadlist(item, opts)
    local dir = fb_utils.get_full_path(item, opts.directory)
    local num_items = opts.items_appended

    if o.concurrent_recursion then
        item = fb_utils.copy_table(item)
        opts.co = fb_utils.coroutine.assert()
        opts.concurrency = 0

        local v_list = { item }
        local refs = setmetatable({ [v_list] = { directory = opts.directory } }, { __mode = "k" })

        fb_utils.coroutine.queue(concurrent_loadlist_wrapper, dir, opts, {}, item, refs)
        concurrent_loadlist_append(v_list, opts, refs)
    else
        custom_loadlist_recursive(dir, opts, {})
    end

    if opts.items_appended == num_items then
        msg.warn(dir, "contained no valid files")
    end
end

local function autoload_dir(path, opts)
    if o.autoload_save_current and path == g.current_file.path then
        mp.commandv("write-watch-later-config")
    end

    loadfile(path, opts)

    local pos = 1
    local file_count = 0
    for _, item in ipairs(state.list) do
        if
            item.type == "file"
            and not g.sub_extensions[fb_utils.get_extension(item.name, "")]
            and not g.audio_extensions[fb_utils.get_extension(item.name, "")]
        then
            local p = fb_utils.get_full_path(item)

            if p == path then
                pos = file_count
            else
                loadfile(p, opts, item.mpv_options)
            end

            file_count = file_count + 1
        end
    end
    mp.commandv("playlist-move", 0, pos + 1)
end

local function open_item(item, opts)
    if fb_utils.parseable_item(item) then
        return loadlist(item, opts)
    end

    local path = fb_utils.get_full_path(item, opts.directory)
    if g.sub_extensions[fb_utils.get_extension(item.name, "")] then
        mp.commandv("sub-add", path, opts.flag == "replace" and "select" or "auto")
    elseif g.audio_extensions[fb_utils.get_extension(item.name, "")] then
        mp.commandv("audio-add", path, opts.flag == "replace" and "select" or "auto")
    else
        if opts.autoload then
            autoload_dir(path, opts)
        else
            loadfile(path, opts, item.mpv_options)
        end
    end
end

local function open_file_coroutine(opts)
    if not state.list[state.selected] then
        return
    end
    if opts.flag == "replace" then
        controls.close()
    end

    local idle = mp.get_property("idle") or "once"
    mp.set_property("idle", "yes")

    if next(state.selection) then
        local selection = fb_utils.sort_keys(state.selection)
        state.selection = {}

        cursor.disable_select_mode()
        ass.update_ass()

        for i = 1, #selection do
            open_item(selection[i], opts)
        end
    else
        local item = state.list[state.selected]
        if opts.flag == "replace" then
            movement.down_dir()
        end
        open_item(item, opts)
    end

    if mp.get_property("idle") == "yes" then
        mp.set_property("idle", idle)
    end
end

local function open_file(flag, autoload)
    local opts = {
        flag = flag,
        autoload = (autoload ~= o.autoload and flag == "replace"),
        directory = state.directory,
        items_appended = 0,
        concurrency = 0,
        co = coroutine.create(open_file_coroutine),
    }
    fb_utils.coroutine.resume_err(opts.co, opts)
end

return {
    add_files = open_file,
}
