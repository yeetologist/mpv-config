local get_file_info, alphanumsort, resolve_titles, resolve_ytdl_title, resolve_ffprobe_title
local settings = {

    dynamic_binds = true,

    key_showplaylist = "",

    key_peek_at_playlist = "",

    key_moveup = "UP",
    key_movedown = "DOWN",
    key_movepageup = "PGUP",
    key_movepagedown = "PGDWN",
    key_movebegin = "HOME",
    key_moveend = "END",
    key_selectfile = "RIGHT LEFT",
    key_unselectfile = "",
    key_playfile = "ENTER",
    key_opennewinstance = "CTRL+ENTER",
    key_removefile = "BS",
    key_closeplaylist = "ESC SHIFT+ENTER",

    key_sortplaylist = "",
    key_shuffleplaylist = "",
    key_reverseplaylist = "",
    key_loadfiles = "",
    key_saveplaylist = "",

    filename_replace = [[
    [
      {
        "protocol": { "all": true },
        "rules": [
          { "%%(%x%x)": "hex_to_char" }
        ]
      }
    ]
  ]],

    loadfiles_filetypes = [[
    [
      "jpg", "jpeg", "png", "tif", "tiff", "gif", "webp", "svg", "bmp",
      "mp3", "wav", "ogm", "flac", "m4a", "wma", "ogg", "opus",
      "mkv", "avi", "mp4", "ogv", "webm", "rmvb", "flv", "wmv", "mpeg", "mpg", "m4v", "3gp"
    ]
  ]],

    loadfiles_on_start = false,
    loadfiles_on_idle_start = false,
    loadfiles_always_append = false,

    sortplaylist_on_file_add = false,

    default_sort = "name-asc",

    system = "auto",

    playlist_savepath = "",

    playlist_save_filename = "",

    save_playlist_on_file_end = false,

    show_playlist_on_fileload = 0,

    sync_cursor_on_load = true,

    loop_cursor = true,

    youtube_dl_executable = "youtube-dl",

    allow_write_watch_later_config = true,

    reset_cursor_on_close = true,
    reset_cursor_on_open = true,

    prefer_titles = "url",

    resolve_url_titles = false,

    resolve_local_titles = false,

    resolve_title_timeout = 15,

    concurrent_title_resolve_limit = 10,

    playlist_display_timeout = 0,

    peek_respect_display_timeout = false,

    showamount = 9,

    scale_playlist_by_window = true,
    style_ass_tags = "{}",
    text_padding_x = 10,
    text_padding_y = 30,

    curtain_opacity = 0,

    set_title_stripped = false,
    title_prefix = "",
    title_suffix = " - mpv",

    slice_longfilenames = false,
    slice_longfilenames_amount = 70,

    playlist_header = "[%cursor/%plen]",

    normal_file = "○ %name",
    hovered_file = "● %name",
    selected_file = "➔ %name",
    playing_file = "▷ %name",
    playing_hovered_file = "▶ %name",
    playing_selected_file = "➤ %name",

    playlist_sliced_prefix = "...",
    playlist_sliced_suffix = "...",

    display_osd_feedback = true,
}
local mp_options = require("mp.options")
mp_options.read_options(settings, "playlistmanager", function(list)
    update_opts(list)
end)

local utils = require("mp.utils")
local log = require("mp.msg")
local assdraw = require("mp.assdraw")

if settings.system == "auto" then
    local o = {}
    if mp.get_property_native("options/vo-mmcss-profile", o) ~= o then
        settings.system = "windows"
    else
        settings.system = "linux"
    end
end

local playlist_visible = false
local strippedname = nil

local directory = nil

local pos = 0
local plen = 0
local cursor = 0
local title_table = {}
local requested_titles = {}

local filetype_lookup = {}
local filename_replacements = {}

local selection, keybindstimer
function update_opts(changelog)
    log.verbose("updating options")

    if changelog.filename_replace then
        if settings.filename_replace ~= "" then
            filename_replacements = utils.parse_json(settings.filename_replace) or {}
        else
            filename_replacements = {}
        end
    end

    if changelog.loadfiles_filetypes then
        local filetypes = utils.parse_json(settings.loadfiles_filetypes) or {}

        filetype_lookup = {}
        for _, ext in ipairs(filetypes) do
            filetype_lookup[ext] = true
        end
    end

    if changelog.resolve_url_titles then
        resolve_titles()
    end

    if changelog.resolve_local_titles then
        resolve_titles()
    end

    if changelog.playlist_display_timeout then
        keybindstimer = mp.add_periodic_timer(settings.playlist_display_timeout, remove_keybinds)
        keybindstimer:kill()
    end

    if playlist_visible then
        showplaylist()
    end
end

update_opts({ filename_replace = true, loadfiles_filetypes = true })

local sort_modes = {
    {
        id = "name-asc",
        title = "name ascending",
        sort_fn = function(a, b, playlist)
            return alphanumsort(playlist[a].string, playlist[b].string)
        end,
    },
    {
        id = "name-desc",
        title = "name descending",
        sort_fn = function(a, b, playlist)
            return alphanumsort(playlist[b].string, playlist[a].string)
        end,
    },
    {
        id = "date-asc",
        title = "date ascending",
        sort_fn = function(a, b)
            return (get_file_info(a).mtime or 0) < (get_file_info(b).mtime or 0)
        end,
    },
    {
        id = "date-desc",
        title = "date descending",
        sort_fn = function(a, b)
            return (get_file_info(a).mtime or 0) > (get_file_info(b).mtime or 0)
        end,
    },
    {
        id = "size-asc",
        title = "size ascending",
        sort_fn = function(a, b)
            return (get_file_info(a).size or 0) < (get_file_info(b).size or 0)
        end,
    },
    {
        id = "size-desc",
        title = "size descending",
        sort_fn = function(a, b)
            return (get_file_info(a).size or 0) > (get_file_info(b).size or 0)
        end,
    },
}

local sort_mode = 1
for mode, sort_data in pairs(sort_modes) do
    if sort_data.id == settings.default_sort then
        sort_mode = mode
    end
end

function is_protocol(path)
    return type(path) == "string" and path:match("^%a[%a%d-_]+://") ~= nil
end

function on_file_loaded()
    refresh_globals()

    local path = mp.get_property("path")
    local media_title = mp.get_property("media-title")
    if path and is_protocol(path) and not title_table[path] and path ~= media_title then
        title_table[path] = media_title
    end

    if settings.sync_cursor_on_load then
        cursor = pos
        if playlist_visible then
            draw_playlist()
        end
    end

    strippedname = stripfilename(mp.get_property("media-title"))
    if settings.show_playlist_on_fileload == 2 then
        showplaylist()
    elseif settings.show_playlist_on_fileload == 1 then
        mp.commandv("show-text", strippedname)
    end
    if settings.set_title_stripped then
        mp.set_property("title", settings.title_prefix .. strippedname .. settings.title_suffix)
    end
end

function on_start_file()
    refresh_globals()
    local filename = mp.get_property("filename")
    local path = mp.get_property("path")
    if not path then
        directory = nil
        return
    end
    if not is_protocol(path) then
        path = utils.join_path(mp.get_property("working-directory") or "", path)
        directory = utils.split_path(path)
    else
        directory = nil
    end

    if settings.loadfiles_on_start and plen == 1 then
        local ext = filename and filename:match("%.([^%.]+)$")
        if ext and filetype_lookup[ext:lower()] then
            log.info("Loading files from playing files directory")
            load_directory()
        end
    end
end

function on_end_file()
    if settings.save_playlist_on_file_end then
        save_playlist()
    end
    strippedname = nil

    directory = nil

    if playlist_visible then
        showplaylist()
    end
end

function refresh_globals()
    pos = mp.get_property_number("playlist-pos") or 0
    plen = mp.get_property_number("playlist-count") or 0
end

function replace_table_has_value(value, valid_values)
    if value == nil or valid_values == nil then
        return false
    end
    return valid_values["all"] or valid_values[value]
end

local filename_replace_functions = {
    hex_to_char = function(x)
        return string.char(tonumber(x, 16))
    end,
}

function stripfilename(pathfile, media_title)
    if pathfile == nil then
        return ""
    end
    local ext = pathfile:match("%.([^%.]+)$")
    local protocol = pathfile:match("^(%a%a+)://")
    if not ext then
        ext = ""
    end
    local tmp = pathfile
    if not media_title then
        for _, v in ipairs(filename_replacements) do
            if replace_table_has_value(ext, v["ext"]) or replace_table_has_value(protocol, v["protocol"]) then
                for _, indexrules in ipairs(v["rules"]) do
                    for rule, override in pairs(indexrules) do
                        override = filename_replace_functions[override] or override
                        tmp = tmp:gsub(rule, override)
                    end
                end
            end
        end
    end
    if settings.slice_longfilenames and tmp:len() > settings.slice_longfilenames_amount + 5 then
        tmp = tmp:sub(1, settings.slice_longfilenames_amount) .. " ..."
    end
    return tmp
end

function get_file_info(item)
    local path = mp.get_property("playlist/" .. item - 1 .. "/filename")
    if not path or is_protocol(path) then
        return {}
    end
    local file_info = utils.file_info(path)
    if not file_info then
        log.warn("failed to read file info for", path)
        return {}
    end

    return file_info
end

function get_name_from_index(i, notitle)
    refresh_globals()
    if plen <= i then
        log.error("no index in playlist", i, "length", plen)
        return nil
    end
    local title = mp.get_property("playlist/" .. i .. "/title")
    local name = mp.get_property("playlist/" .. i .. "/filename")
    if not name then
        return nil
    end

    local should_use_title = settings.prefer_titles == "all" or is_protocol(name) and settings.prefer_titles == "url"
    if not title and should_use_title then
        local mtitle = mp.get_property("media-title")
        if i == pos and mp.get_property("filename") ~= mtitle then
            if not title_table[name] then
                title_table[name] = mtitle
            end
            title = mtitle
        elseif title_table[name] then
            title = title_table[name]
        end
    end

    if title and not notitle and should_use_title then
        return stripfilename(title, true):gsub("\\", "\\\239\187\191"):gsub("{", "\\{"):gsub("^ ", "\\h")
    end

    if string.sub(name, 1, 1) == "/" or name:match("^%a:[/\\]") then
        name = select(2, utils.split_path(name))
    end
    return stripfilename(name):gsub("\\", "\\\239\187\191"):gsub("{", "\\{"):gsub("^ ", "\\h")
end

function parse_header(string)
    local esc_title = stripfilename(mp.get_property("media-title"), true):gsub("%%", "%%%%")
    local esc_file = stripfilename(mp.get_property("filename")):gsub("%%", "%%%%")
    return string
        :gsub("%%N", "\\N")
        :gsub("%%pos", mp.get_property_number("playlist-pos", 0) + 1)
        :gsub("%%plen", mp.get_property("playlist-count"))
        :gsub("%%cursor", cursor + 1)
        :gsub("%%mediatitle", esc_title)
        :gsub("%%filename", esc_file)
        :gsub("%%%%", "%%")
end

function parse_filename(string, name, index)
    local base = tostring(plen):len()
    local esc_name = stripfilename(name):gsub("%%", "%%%%")
    return string
        :gsub("%%N", "\\N")
        :gsub("%%pos", string.format("%0" .. base .. "d", index + 1))
        :gsub("%%name", esc_name)
        :gsub("%%%%", "%%")
end

function parse_filename_by_index(index)
    local template = settings.normal_file

    local is_idle = mp.get_property_native("idle-active")
    local position = is_idle and -1 or pos

    if index == position then
        if index == cursor then
            if selection then
                template = settings.playing_selected_file
            else
                template = settings.playing_hovered_file
            end
        else
            template = settings.playing_file
        end
    elseif index == cursor then
        if selection then
            template = settings.selected_file
        else
            template = settings.hovered_file
        end
    end

    return parse_filename(template, get_name_from_index(index), index)
end

function draw_playlist()
    refresh_globals()
    local ass = assdraw.ass_new()

    local _, _, a = mp.get_osd_size()
    local h = 360
    local w = h * a

    if settings.curtain_opacity ~= nil and settings.curtain_opacity ~= 0 and settings.curtain_opacity < 1.0 then
        local alpha = 255 - math.ceil(255 * settings.curtain_opacity)
        ass.text = string.format("{\\pos(0,0)\\rDefault\\an7\\1c&H000000&\\alpha&H%X&}", alpha)
        ass:draw_start()
        ass:rect_cw(0, 0, w, h)
        ass:draw_stop()
        ass:new_event()
    end

    ass:append(settings.style_ass_tags)

    if mp.get_property("osd-align-x") == "left" and mp.get_property("osd-align-y") == "top" then
        ass:pos(settings.text_padding_x, settings.text_padding_y)
    end

    if settings.playlist_header ~= "" then
        ass:append(parse_header(settings.playlist_header) .. "\\N")
    end

    local visible_indices = {}

    local one_based_cursor = cursor + 1
    table.insert(visible_indices, one_based_cursor)

    local offset = 1
    local visible_indices_length = 1
    while visible_indices_length < settings.showamount and visible_indices_length < plen do
        local below = one_based_cursor + offset
        if below <= plen then
            table.insert(visible_indices, below)
            visible_indices_length = visible_indices_length + 1
        end

        local above = one_based_cursor - offset
        if above >= 1 and visible_indices_length < settings.showamount and visible_indices_length < plen then
            table.insert(visible_indices, 1, above)
            visible_indices_length = visible_indices_length + 1
        end

        offset = offset + 1
    end

    for display_index, playlist_index in pairs(visible_indices) do
        if display_index == 1 and playlist_index ~= 1 then
            ass:append(settings.playlist_sliced_prefix .. "\\N")
        elseif display_index == settings.showamount and playlist_index ~= plen then
            ass:append(settings.playlist_sliced_suffix)
        else
            ass:append(parse_filename_by_index(playlist_index - 1) .. "\\N")
        end
    end

    if settings.scale_playlist_by_window then
        w, h = 0, 0
    end
    mp.set_osd_ass(w, h, ass.text)
end

local peek_display_timer
local peek_button_pressed = false

function peek_timeout()
    if peek_display_timer then
        peek_display_timer:kill()
    end
    if not peek_button_pressed and not playlist_visible then
        remove_keybinds()
    end
end

function handle_complex_playlist_toggle(table)
    local event = table["event"]
    if event == "press" then
        log.error("Complex key event not supported. Falling back to normal playlist display.")
        showplaylist()
    elseif event == "down" then
        showplaylist(1000000)
        if settings.peek_respect_display_timeout then
            peek_button_pressed = true
            peek_display_timer = mp.add_periodic_timer(settings.playlist_display_timeout, peek_timeout)
        end
    elseif event == "up" then
        playlist_visible = false

        local function remove_keybinds_after_timeout()
            if not playlist_visible then
                remove_keybinds()
            end
        end

        if settings.peek_respect_display_timeout then
            peek_button_pressed = false
            if not peek_display_timer or not peek_display_timer:is_enabled() then
                mp.add_timeout(0.01, remove_keybinds_after_timeout)
            end
        else
            mp.add_timeout(0.01, remove_keybinds_after_timeout)
        end
    end
end

function toggle_playlist(show_function)
    local show = show_function or showplaylist
    if playlist_visible then
        remove_keybinds()
    else
        show(0)
    end
end

function showplaylist(duration)
    refresh_globals()
    if plen == 0 then
        return
    end
    if not playlist_visible and settings.reset_cursor_on_open then
        resetcursor()
    end

    playlist_visible = true
    add_keybinds()

    draw_playlist()
    keybindstimer:kill()

    local dur = duration or settings.playlist_display_timeout
    if dur > 0 then
        keybindstimer = mp.add_periodic_timer(dur, remove_keybinds)
    end
end

function showplaylist_non_interactive(duration)
    refresh_globals()
    if plen == 0 then
        return
    end
    if not playlist_visible and settings.reset_cursor_on_open then
        resetcursor()
    end
    playlist_visible = true
    draw_playlist()
    keybindstimer:kill()

    local dur = duration or settings.playlist_display_timeout
    if dur > 0 then
        keybindstimer = mp.add_periodic_timer(dur, remove_keybinds)
    end
end

function selectfile()
    refresh_globals()
    if plen == 0 then
        return
    end
    if not selection then
        selection = cursor
    else
        selection = nil
    end
    showplaylist()
end

function unselectfile()
    selection = nil
    showplaylist()
end

function resetcursor()
    selection = nil
    cursor = mp.get_property_number("playlist-pos") or 1
end

function removefile()
    refresh_globals()
    if plen == 0 then
        return
    end
    selection = nil
    if cursor == pos then
        mp.command('script-message unseenplaylist mark true "playlistmanager avoid conflict when removing file"')
    end
    mp.commandv("playlist-remove", cursor)
    if cursor == plen - 1 then
        cursor = cursor - 1
    end
    if plen == 1 then
        remove_keybinds()
    else
        showplaylist()
    end
end

function moveup()
    refresh_globals()
    if plen == 0 then
        return
    end
    if cursor ~= 0 then
        if selection then
            mp.commandv("playlist-move", cursor, cursor - 1)
        end
        cursor = cursor - 1
    elseif settings.loop_cursor then
        if selection then
            mp.commandv("playlist-move", cursor, plen)
        end
        cursor = plen - 1
    end
    showplaylist()
end

function movedown()
    refresh_globals()
    if plen == 0 then
        return
    end
    if cursor ~= plen - 1 then
        if selection then
            mp.commandv("playlist-move", cursor, cursor + 2)
        end
        cursor = cursor + 1
    elseif settings.loop_cursor then
        if selection then
            mp.commandv("playlist-move", cursor, 0)
        end
        cursor = 0
    end
    showplaylist()
end

function movepageup()
    refresh_globals()
    if plen == 0 or cursor == 0 then
        return
    end
    local prev_cursor = cursor
    cursor = cursor - settings.showamount
    if cursor < 0 then
        cursor = 0
    end
    if selection then
        mp.commandv("playlist-move", prev_cursor, cursor)
    end
    showplaylist()
end

function movepagedown()
    refresh_globals()
    if plen == 0 or cursor == plen - 1 then
        return
    end
    local prev_cursor = cursor
    cursor = cursor + settings.showamount
    if cursor >= plen then
        cursor = plen - 1
    end
    if selection then
        mp.commandv("playlist-move", prev_cursor, cursor + 1)
    end
    showplaylist()
end

function movebegin()
    refresh_globals()
    if plen == 0 or cursor == 0 then
        return
    end
    local prev_cursor = cursor
    cursor = 0
    if selection then
        mp.commandv("playlist-move", prev_cursor, cursor)
    end
    showplaylist()
end

function moveend()
    refresh_globals()
    if plen == 0 or cursor == plen - 1 then
        return
    end
    local prev_cursor = cursor
    cursor = plen - 1
    if selection then
        mp.commandv("playlist-move", prev_cursor, cursor + 1)
    end
    showplaylist()
end

function write_watch_later(force_write)
    if settings.allow_write_watch_later_config then
        if mp.get_property_bool("save-position-on-quit") or force_write then
            mp.command("write-watch-later-config")
        end
    end
end

function playlist_next(force_write)
    write_watch_later(force_write)
    mp.commandv("playlist-next", "weak")
end

function playlist_prev(force_write)
    write_watch_later(force_write)
    mp.commandv("playlist-prev", "weak")
end

function playfile()
    refresh_globals()
    if plen == 0 then
        return
    end
    selection = nil
    local is_idle = mp.get_property_native("idle-active")
    if cursor ~= pos or is_idle then
        write_watch_later()
        mp.set_property_number("playlist-pos", cursor)
    else
        if cursor ~= plen - 1 then
            cursor = cursor + 1
        end
        write_watch_later()
        mp.commandv("playlist-next", "weak")
    end
    if settings.show_playlist_on_fileload ~= 2 then
        remove_keybinds()
    end
end

function open_new_instance()
    refresh_globals()
    if plen == 0 then
        return
    end
    local path = mp.get_property("playlist/" .. cursor .. "/filename")
    if not path then
        return
    end
    mp.commandv("run", "mpv", "--", path)
    mp.osd_message("Opened in new mpv: " .. get_name_from_index(cursor, true))
end

function file_filter(filenames)
    local files = {}
    for i = 1, #filenames do
        local file = filenames[i]
        local ext = file:match("%.([^%.]+)$")
        if ext and filetype_lookup[ext:lower()] then
            table.insert(files, file)
        end
    end
    return files
end

function get_playlist_filenames_set()
    local filenames = {}
    for n = 0, plen - 1, 1 do
        local filename = mp.get_property("playlist/" .. n .. "/filename")
        if filename then
            local _, file = utils.split_path(filename)
            filenames[file] = true
        end
    end
    return filenames
end

function load_directory(force_dir)
    refresh_globals()
    if not directory and plen > 0 then
        return
    end
    local dir
    local hasfile = true
    if plen == 0 then
        hasfile = false
        dir = mp.get_property("working-directory") or ""
    else
        dir = directory
    end

    if dir == "." then
        dir = ""
    end
    if force_dir then
        dir = force_dir
    end

    local files = file_filter(utils.readdir(dir, "files"))
    table.sort(files, alphanumsort)

    if files == nil then
        log.verbose("no files in directory")
        return
    end

    local filenames = get_playlist_filenames_set()
    local c, c2 = 0, 0
    if files then
        local cur = false
        local filename = mp.get_property("filename")
        for _, file in ipairs(files) do
            if file == nil or file[1] == "." then
                break
            end
            local appendstr = "append"
            if not hasfile then
                cur = true
                appendstr = "append-play"
                hasfile = true
            end
            if filename == file then
                cur = true
            elseif not filenames[file] and (cur or settings.loadfiles_always_append) then
                mp.commandv("loadfile", utils.join_path(dir, file), appendstr)
                log.info("Appended to playlist: " .. file)
                c2 = c2 + 1
            elseif not filenames[file] then
                mp.commandv("loadfile", utils.join_path(dir, file), appendstr)
                log.info("Prepended to playlist: " .. file)
                mp.commandv("playlist-move", mp.get_property_number("playlist-count", 1) - 1, c)
                c = c + 1
            end
        end
        if c2 > 0 or c > 0 then
            log.info("Added " .. c + c2 .. " files to playlist")
        else
            log.info("No additional files found")
        end
        cursor = mp.get_property_number("playlist-pos") or 1
    else
        log.error("Could not scan for files: " .. (error or ""))
    end
    refresh_globals()
    if playlist_visible then
        showplaylist()
    elseif settings.display_osd_feedback then
        if c2 > 0 or c > 0 then
            mp.osd_message("Added " .. c + c2 .. " files to playlist")
        else
            mp.osd_message("No additional files found")
        end
    end
    return c + c2
end

function parse_home(path)
    if not path:find("^~") then
        return path
    end
    local home_dir = os.getenv("HOME") or os.getenv("USERPROFILE")
    if not home_dir then
        local drive = os.getenv("HOMEDRIVE")
        local home_path = os.getenv("HOMEPATH")
        if drive and home_path then
            home_dir = utils.join_path(drive, home_path)
        else
            log.error("Couldn't find home dir.")
            return nil
        end
    end
    local result = path:gsub("^~", home_dir)
    return result
end

local interactive_save = false
function activate_playlist_save()
    if interactive_save then
        remove_keybinds()
        mp.command('script-message playlistmanager-save-interactive "start interactive filenaming process"')
    else
        save_playlist()
    end
end

function save_playlist(requested_name)
    local entries = mp.get_property_native("playlist") or {}
    local length = #entries
    if length == 0 then
        return
    end
    for _, entry in ipairs(entries) do
        if not entry.filename then
            log.error("Cannot save a playlist entry without a filename")
            return
        end
    end

    local savepath
    if settings.playlist_savepath == nil or settings.playlist_savepath == "" then
        savepath = mp.command_native({ "expand-path", "~~home/" }) .. "/playlists"
    else
        savepath = parse_home(settings.playlist_savepath)
        if savepath == nil then
            return
        end
    end

    if utils.readdir(savepath) == nil then
        local windows_args = { "powershell", "-NoProfile", "-Command", "mkdir", savepath }
        local unix_args = { "mkdir", savepath }
        local args = settings.system == "windows" and windows_args or unix_args
        local res = utils.subprocess({ args = args, cancellable = false })
        if res.status ~= 0 then
            log.error(
                "Failed to create playlist save directory " .. savepath .. ". Error: " .. (res.error or "unknown")
            )
            return
        end
    end

    local name = requested_name
    if name == nil then
        if settings.playlist_save_filename == nil or settings.playlist_save_filename == "" then
            local date = os.date("*t")
            local datestring = ("%02d-%02d-%02d_%02d-%02d-%02d"):format(
                date.year,
                date.month,
                date.day,
                date.hour,
                date.min,
                date.sec
            )

            name = datestring .. "_playlist-size_" .. length .. ".m3u"
        else
            name = settings.playlist_save_filename
        end
    end

    savepath = utils.join_path(savepath, name)
    local file, err = io.open(savepath, "w")
    if not file then
        log.error("Error in creating playlist file, check permissions. Error: " .. (err or "unknown"))
    else
        file:write("#EXTM3U\n")
        local pwd = mp.get_property("working-directory") or ""
        for _, entry in ipairs(entries) do
            local filename = entry.filename
            local fullpath = is_protocol(filename) and filename or utils.join_path(pwd, filename)
            local title = entry.title or title_table[filename]
            if title then
                file:write("#EXTINF:," .. title .. "\n")
            end
            file:write(fullpath, "\n")
        end
        local saved_msg = "Playlist written to: " .. savepath
        if settings.display_osd_feedback then
            mp.osd_message(saved_msg)
        end
        log.info(saved_msg)
        file:close()
    end
end

function alphanumsort(a, b)
    local function padnum(d)
        local dec, n = string.match(d, "(%.?)0*(.+)")
        return #dec > 0 and ("%.12f"):format(d) or ("%s%03d%s"):format(dec, #n, n)
    end
    return tostring(a):lower():gsub("%.?%d+", padnum) .. ("%3d"):format(#b)
        < tostring(b):lower():gsub("%.?%d+", padnum) .. ("%3d"):format(#a)
end

function sortplaylist(startover)
    local playlist = mp.get_property_native("playlist")
    if #playlist < 2 then
        return
    end

    local order = {}
    for i = 1, #playlist do
        order[i] = i
        playlist[i].string = get_name_from_index(i - 1, true)
    end

    table.sort(order, function(a, b)
        return sort_modes[sort_mode].sort_fn(a, b, playlist)
    end)

    for i = 1, #playlist do
        playlist[order[i]].new_pos = i
    end

    for i = 1, #playlist do
        while true do
            local j = playlist[i].new_pos
            if i == j then
                break
            end
            mp.commandv("playlist-move", i - 1, (j + 1) - 1)
            mp.commandv("playlist-move", (j - 1) - 1, i - 1)
            playlist[j], playlist[i] = playlist[i], playlist[j]
        end
    end

    for i = 1, #playlist do
        local filename = mp.get_property("playlist/" .. i - 1 .. "/filename")
        local ext = filename and filename:match("%.([^%.]+)$")
        if not ext or not filetype_lookup[ext:lower()] then
            mp.commandv("playlist-move", i - 1, #playlist)
        end
    end

    cursor = mp.get_property_number("playlist-pos") or 0
    if startover then
        mp.set_property_number("playlist-pos", 0)
    end
    if playlist_visible then
        showplaylist()
    end
    if settings.display_osd_feedback then
        mp.osd_message("Playlist sorted with " .. sort_modes[sort_mode].title)
    end
end

function reverseplaylist()
    local length = mp.get_property_number("playlist-count") or 0
    if length < 2 then
        return
    end
    for outer = 1, length - 1, 1 do
        mp.commandv("playlist-move", outer, 0)
    end
    if playlist_visible then
        showplaylist()
    elseif settings.display_osd_feedback then
        mp.osd_message("Playlist reversed")
    end
end

function shuffleplaylist()
    refresh_globals()
    if plen < 2 then
        return
    end
    mp.command("playlist-shuffle")
    math.randomseed(os.time())
    mp.commandv("playlist-move", pos, math.random(0, plen - 1))

    local playlist = mp.get_property_native("playlist")
    for i = 1, #playlist do
        local filename = mp.get_property("playlist/" .. i - 1 .. "/filename")
        local ext = filename and filename:match("%.([^%.]+)$")
        if not ext or not filetype_lookup[ext:lower()] then
            mp.commandv("playlist-move", i - 1, #playlist)
        end
    end

    mp.set_property_number("playlist-pos", 0)
    refresh_globals()
    if playlist_visible then
        showplaylist()
    elseif settings.display_osd_feedback then
        mp.osd_message("Playlist shuffled")
    end
end

function bind_keys(keys, name, func, opts)
    if keys == nil or keys == "" then
        mp.add_key_binding(keys, name, func, opts)
        return
    end
    local i = 1
    for key in keys:gmatch("[^%s]+") do
        local prefix = i == 1 and "" or i
        mp.add_key_binding(key, name .. prefix, func, opts)
        i = i + 1
    end
end

function bind_keys_forced(keys, name, func, opts)
    if keys == nil or keys == "" then
        mp.add_forced_key_binding(keys, name, func, opts)
        return
    end
    local i = 1
    for key in keys:gmatch("[^%s]+") do
        local prefix = i == 1 and "" or i
        mp.add_forced_key_binding(key, name .. prefix, func, opts)
        i = i + 1
    end
end

function unbind_keys(keys, name)
    if keys == nil or keys == "" then
        mp.remove_key_binding(name)
        return
    end
    local i = 1
    for _ in keys:gmatch("[^%s]+") do
        local prefix = i == 1 and "" or i
        mp.remove_key_binding(name .. prefix)
        i = i + 1
    end
end

function add_keybinds()
    bind_keys_forced(settings.key_moveup, "moveup", moveup, "repeatable")
    bind_keys_forced(settings.key_movedown, "movedown", movedown, "repeatable")
    bind_keys_forced(settings.key_movepageup, "movepageup", movepageup, "repeatable")
    bind_keys_forced(settings.key_movepagedown, "movepagedown", movepagedown, "repeatable")
    bind_keys_forced(settings.key_movebegin, "movebegin", movebegin, "repeatable")
    bind_keys_forced(settings.key_moveend, "moveend", moveend, "repeatable")
    bind_keys_forced(settings.key_selectfile, "selectfile", selectfile)
    bind_keys_forced(settings.key_unselectfile, "unselectfile", unselectfile)
    bind_keys_forced(settings.key_playfile, "playfile", playfile)
    bind_keys_forced(settings.key_opennewinstance, "opennewinstance", open_new_instance)
    bind_keys_forced(settings.key_removefile, "removefile", removefile, "repeatable")
    bind_keys_forced(settings.key_closeplaylist, "closeplaylist", remove_keybinds)
end

function remove_keybinds()
    keybindstimer:kill()
    keybindstimer = mp.add_periodic_timer(settings.playlist_display_timeout, remove_keybinds)
    keybindstimer:kill()
    mp.set_osd_ass(0, 0, "")
    playlist_visible = false
    if settings.reset_cursor_on_close then
        resetcursor()
    end
    if settings.dynamic_binds then
        unbind_keys(settings.key_moveup, "moveup")
        unbind_keys(settings.key_movedown, "movedown")
        unbind_keys(settings.key_movepageup, "movepageup")
        unbind_keys(settings.key_movepagedown, "movepagedown")
        unbind_keys(settings.key_movebegin, "movebegin")
        unbind_keys(settings.key_moveend, "moveend")
        unbind_keys(settings.key_selectfile, "selectfile")
        unbind_keys(settings.key_unselectfile, "unselectfile")
        unbind_keys(settings.key_playfile, "playfile")
        unbind_keys(settings.key_opennewinstance, "opennewinstance")
        unbind_keys(settings.key_removefile, "removefile")
        unbind_keys(settings.key_closeplaylist, "closeplaylist")
    end
end

keybindstimer = mp.add_periodic_timer(settings.playlist_display_timeout, remove_keybinds)
keybindstimer:kill()

if not settings.dynamic_binds then
    add_keybinds()
end

if settings.loadfiles_on_idle_start and mp.get_property_number("playlist-count", 0) == 0 then
    load_directory()
end

mp.observe_property("playlist-count", "number", function(_, plcount)
    if settings.sortplaylist_on_file_add and (plcount > plen) then
        log.info("Added files will be automatically sorted")
        refresh_globals()
        sortplaylist()
    end
    if playlist_visible then
        showplaylist()
    end
    resolve_titles()
end)

local url_request_queue = {}
function url_request_queue.push(item)
    table.insert(url_request_queue, item)
end
function url_request_queue.pop()
    return table.remove(url_request_queue, 1)
end
local url_titles_to_fetch = url_request_queue
local ongoing_url_requests = {}

local url_title_fetch_timer
function url_fetching_throttler()
    if #url_titles_to_fetch == 0 then
        url_title_fetch_timer:kill()
    end

    local ongoing_url_requests_count = 0
    for _, ongoing in pairs(ongoing_url_requests) do
        if ongoing then
            ongoing_url_requests_count = ongoing_url_requests_count + 1
        end
    end

    local amount_to_fetch = math.max(0, settings.concurrent_title_resolve_limit - ongoing_url_requests_count)
    for _ = 1, amount_to_fetch, 1 do
        local file = url_titles_to_fetch.pop()
        if file then
            ongoing_url_requests[file] = true
            resolve_ytdl_title(file)
        end
    end
end

url_title_fetch_timer = mp.add_periodic_timer(0.1, url_fetching_throttler)
url_title_fetch_timer:kill()

local local_request_queue = {}
function local_request_queue.push(item)
    table.insert(local_request_queue, item)
end
function local_request_queue.pop()
    return table.remove(local_request_queue, 1)
end
local local_titles_to_fetch = local_request_queue
local ongoing_local_request = false

function local_fetching_throttler()
    if not ongoing_local_request then
        local file = local_titles_to_fetch.pop()
        if file then
            ongoing_local_request = true
            resolve_ffprobe_title(file)
        end
    end
end

function resolve_titles()
    if settings.prefer_titles == "none" then
        return
    end
    if not settings.resolve_url_titles and not settings.resolve_local_titles then
        return
    end

    local length = mp.get_property_number("playlist-count") or 0
    if length < 2 then
        return
    end
    local added_urls = false
    local added_local = false
    for i = 0, length - 1, 1 do
        local filename = mp.get_property("playlist/" .. i .. "/filename")
        local title = mp.get_property("playlist/" .. i .. "/title")
        if i ~= pos and filename and not title and not title_table[filename] and not requested_titles[filename] then
            requested_titles[filename] = true
            if filename:match("^https?://") then
                url_titles_to_fetch.push(filename)
                added_urls = true
            elseif settings.prefer_titles == "all" then
                local_titles_to_fetch.push(filename)
                added_local = true
            end
        end
    end
    if added_urls then
        url_title_fetch_timer:resume()
    end
    if added_local then
        local_fetching_throttler()
    end
end

function resolve_ytdl_title(filename)
    local args = {
        settings.youtube_dl_executable,
        "--no-playlist",
        "--flat-playlist",
        "-sJ",
        "--no-config",
        filename,
    }
    local req = mp.command_native_async({
        name = "subprocess",
        args = args,
        playback_only = false,
        capture_stdout = true,
    }, function(_, res)
        ongoing_url_requests[filename] = false
        if res.killed_by_us then
            log.verbose("Request to resolve url title " .. filename .. " timed out")
            return
        end
        if res.status == 0 then
            local json, err = utils.parse_json(res.stdout)
            if not err and type(json) == "table" and type(json.title) == "string" then
                local is_playlist = json["_type"] and json["_type"] == "playlist"
                local title = (is_playlist and "[playlist]: " or "") .. json["title"]
                log.verbose(filename .. " resolved to '" .. title .. "'")
                title_table[filename] = title
                refresh_globals()
                if playlist_visible then
                    showplaylist()
                end
            else
                log.error("Failed parsing json, reason: " .. (err or "unknown"))
            end
        else
            log.error("Failed to resolve url title " .. filename .. " Error: " .. (res.error or "unknown"))
        end
    end)

    mp.add_timeout(settings.resolve_title_timeout, function()
        if req then
            mp.abort_async_command(req)
        end
        ongoing_url_requests[filename] = false
    end)
end

function resolve_ffprobe_title(filename)
    local args = { "ffprobe", "-show_format", "-show_entries", "format=tags", "-loglevel", "quiet", filename }
    mp.command_native_async({
        name = "subprocess",
        args = args,
        playback_only = false,
        capture_stdout = true,
    }, function(_, res)
        ongoing_local_request = false
        local_fetching_throttler()
        if res.killed_by_us then
            log.verbose("Request to resolve local title " .. filename .. " timed out")
            return
        end
        if res.status == 0 then
            local title = string.match(res.stdout, "title=([^\n\r]+)")
            if title then
                log.verbose(filename .. " resolved to '" .. title .. "'")
                title_table[filename] = title
                refresh_globals()
                if playlist_visible then
                    showplaylist()
                end
            end
        else
            log.error("Failed to resolve local title " .. filename .. " Error: " .. (res.error or "unknown"))
        end
    end)
end

function handlemessage(msg, value, value2)
    if msg == "show" and value == "playlist" then
        if value2 ~= "toggle" then
            showplaylist(value2)
            return
        else
            toggle_playlist(showplaylist)
            return
        end
    end
    if msg == "show" and value == "playlist-nokeys" then
        if value2 ~= "toggle" then
            showplaylist_non_interactive(value2)
            return
        else
            toggle_playlist(showplaylist_non_interactive)
            return
        end
    end
    if msg == "show" and value == "filename" and strippedname and value2 then
        mp.commandv("show-text", strippedname, tonumber(value2) * 1000)
        return
    end
    if msg == "show" and value == "filename" and strippedname then
        mp.commandv("show-text", strippedname)
        return
    end
    if msg == "sort" then
        sortplaylist(value)
        return
    end
    if msg == "shuffle" then
        shuffleplaylist()
        return
    end
    if msg == "reverse" then
        reverseplaylist()
        return
    end
    if msg == "loadfiles" then
        load_directory(value)
        return
    end
    if msg == "save" then
        save_playlist(value)
        return
    end
    if msg == "playlist-next" then
        playlist_next(true)
        return
    end
    if msg == "playlist-prev" then
        playlist_prev(true)
        return
    end
    if msg == "enable-interactive-save" then
        interactive_save = true
    end
    if msg == "close" then
        remove_keybinds()
    end
end

mp.register_script_message("playlistmanager", handlemessage)

bind_keys(settings.key_sortplaylist, "sortplaylist", function()
    sortplaylist()
    sort_mode = sort_mode + 1
    if sort_mode > #sort_modes then
        sort_mode = 1
    end
end)
bind_keys(settings.key_shuffleplaylist, "shuffleplaylist", shuffleplaylist)
bind_keys(settings.key_reverseplaylist, "reverseplaylist", reverseplaylist)
bind_keys(settings.key_loadfiles, "loadfiles", load_directory)
bind_keys(settings.key_saveplaylist, "saveplaylist", activate_playlist_save)
mp.add_key_binding(nil, "showplaylist", showplaylist)
bind_keys(settings.key_showplaylist, "showplaylist", showplaylist)
bind_keys(settings.key_peek_at_playlist, "peek_at_playlist", handle_complex_playlist_toggle, { complex = true })

mp.register_event("start-file", on_start_file)
mp.register_event("file-loaded", on_file_loaded)
mp.register_event("end-file", on_end_file)
