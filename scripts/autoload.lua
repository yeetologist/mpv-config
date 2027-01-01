local MAXENTRIES = 5000

local msg = require("mp.msg")
local options = require("mp.options")
local utils = require("mp.utils")

local o = {
    disabled = false,
    images = true,
    videos = true,
    audio = true,
    ignore_hidden = true,
}
options.read_options(o)

function Set(t)
    local set = {}
    for _, v in pairs(t) do
        set[v] = true
    end
    return set
end

function SetUnion(a, b)
    local res = {}
    for k in pairs(a) do
        res[k] = true
    end
    for k in pairs(b) do
        res[k] = true
    end
    return res
end

local EXTENSIONS_VIDEO = Set({
    "3g2",
    "3gp",
    "avi",
    "flv",
    "m2ts",
    "m4v",
    "mj2",
    "mkv",
    "mov",
    "mp4",
    "mpeg",
    "mpg",
    "ogv",
    "rmvb",
    "webm",
    "wmv",
    "y4m",
})

local EXTENSIONS_AUDIO = Set({
    "aiff",
    "ape",
    "au",
    "flac",
    "m4a",
    "mka",
    "mp3",
    "oga",
    "ogg",
    "ogm",
    "opus",
    "wav",
    "wma",
})

local EXTENSIONS_IMAGES = Set({
    "avif",
    "bmp",
    "gif",
    "j2k",
    "jp2",
    "jpeg",
    "jpg",
    "jxl",
    "png",
    "svg",
    "tga",
    "tif",
    "tiff",
    "webp",
})

local EXTENSIONS = Set({})
if o.videos then
    EXTENSIONS = SetUnion(EXTENSIONS, EXTENSIONS_VIDEO)
end
if o.audio then
    EXTENSIONS = SetUnion(EXTENSIONS, EXTENSIONS_AUDIO)
end
if o.images then
    EXTENSIONS = SetUnion(EXTENSIONS, EXTENSIONS_IMAGES)
end

function add_files_at(index, files)
    index = index - 1
    local oldcount = mp.get_property_number("playlist-count", 1)
    for i = 1, #files do
        mp.commandv("loadfile", files[i], "append")
        mp.commandv("playlist-move", oldcount + i - 1, index + i - 1)
    end
end

function get_extension(path)
    local match = string.match(path, "%.([^%.]+)$")
    if match == nil then
        return "nomatch"
    else
        return match
    end
end

local function filter_files(t, iter)
    for i = #t, 1, -1 do
        if not iter(t[i]) then
            table.remove(t, i)
        end
    end
end

function alphanumsort(filenames)
    local function padnum(n, d)
        return #d > 0 and ("%03d%s%.12f"):format(#n, n, tonumber(d) / (10 ^ #d)) or ("%03d%s"):format(#n, n)
    end

    local tuples = {}
    for i, f in ipairs(filenames) do
        tuples[i] = { f:lower():gsub("0*(%d+)%.?(%d*)", padnum), f }
    end
    table.sort(tuples, function(a, b)
        return a[1] == b[1] and #b[2] < #a[2] or a[1] < b[1]
    end)
    for i, tuple in ipairs(tuples) do
        filenames[i] = tuple[2]
    end
    return filenames
end

local autoloaded = nil

function get_playlist_filenames(pl_count)
    local filenames = {}
    for n = 0, pl_count - 1, 1 do
        local filename = mp.get_property("playlist/" .. n .. "/filename")
        if filename then
            local _, file = utils.split_path(filename)
            filenames[file] = true
        end
    end
    return filenames
end

function find_and_add_entries()
    local path = mp.get_property("path") or ""
    local dir, filename = utils.split_path(path)
    msg.trace(("dir: %s, filename: %s"):format(dir, filename))
    if o.disabled then
        msg.verbose("stopping: autoload disabled")
        return
    elseif #dir == 0 then
        msg.verbose("stopping: not a local path")
        return
    end

    local pl_count = mp.get_property_number("playlist-count", 1)
    if
        (pl_count > 1 and autoloaded == nil)
        or (pl_count == 1 and EXTENSIONS[string.lower(get_extension(filename))] == nil)
    then
        msg.verbose("stopping: manually made playlist")
        return
    else
        autoloaded = true
    end

    local pl = mp.get_property_native("playlist", {})
    local pl_current = mp.get_property_number("playlist-pos-1", 1)
    msg.trace(("playlist-pos-1: %s, playlist: %s"):format(pl_current, utils.to_string(pl)))

    local files = utils.readdir(dir, "files")
    if files == nil then
        msg.verbose("no other files in directory")
        return
    end
    filter_files(files, function(v)
        if o.ignore_hidden and not (v == filename) and string.match(v, "^%.") then
            return false
        end
        local ext = get_extension(v)
        if ext == nil then
            return false
        end
        return EXTENSIONS[string.lower(ext)]
    end)
    alphanumsort(files)

    if dir == "." then
        dir = ""
    end

    local current
    for i = 1, #files do
        if files[i] == filename then
            current = i
            break
        end
    end
    if current == nil then
        return
    end
    msg.trace("current file position in files: " .. current)

    local append = { [-1] = {}, [1] = {} }
    local filenames = get_playlist_filenames(pl_count)
    for direction = -1, 1, 2 do
        for i = 1, MAXENTRIES do
            local file = files[current + i * direction]
            if file == nil or file[1] == "." then
                break
            end

            local filepath = dir .. file
            if filenames[file] then
                break
            end

            if direction == -1 then
                if pl_current == 1 then
                    msg.info("Prepending " .. file)
                    table.insert(append[-1], 1, filepath)
                end
            else
                msg.info("Adding " .. file)
                table.insert(append[1], filepath)
            end
        end
    end

    add_files_at(pl_current + 1, append[1])
    add_files_at(pl_current, append[-1])
end

mp.register_event("start-file", find_and_add_entries)
