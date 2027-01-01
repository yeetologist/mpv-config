local mp = require("mp")

local o = require("modules.options")
local g = require("modules.globals")
local fb_utils = require("modules.utils")
local fb = require("modules.apis.fb")

local function setup_extensions_list()
    for ext in fb_utils.iterate_opt(o.subtitle_extensions:lower(), ",") do
        g.sub_extensions[ext] = true
        g.extensions[ext] = true
    end

    for ext in fb_utils.iterate_opt(o.audio_extensions:lower(), ",") do
        g.audio_extensions[ext] = true
        g.extensions[ext] = true
    end

    for _, ext in ipairs(g.compatible_file_extensions) do
        g.extensions[ext] = true
    end

    for str in fb_utils.iterate_opt(o.extension_whitelist:lower(), ",") do
        g.extensions[str] = true
    end

    for str in fb_utils.iterate_opt(o.extension_blacklist:lower(), ",") do
        g.extensions[str] = nil
    end
end

local function setup_root()
    for str in fb_utils.iterate_opt(o.root) do
        local path = mp.command_native({ "expand-path", str })
        path = fb_utils.fix_path(path, true)

        local temp = { name = path, type = "dir", label = str, ass = fb_utils.ass_escape(str, true) }

        g.root[#g.root + 1] = temp
    end

    if g.PLATFORM == "windows" then
        fb.register_root_item("C:/")
    elseif g.PLATFORM ~= nil then
        fb.register_root_item("/")
    end
end

local function decode_uri_component(hex)
    local code = tonumber(hex, 16)
    return string.char(code)
end

local function setup_substitutions()
    if o.map_dvd_device then
        fb.register_path_substitution("^dvd://.*", function()
            return fb_utils.absolute_path(mp.get_property("dvd-device", "/dev/dvd") .. "/")
        end)
    end

    if o.map_bd_device then
        fb.register_path_substitution("^bd://.*", function()
            return fb_utils.absolute_path(mp.get_property("bd-device", "/dev/bd") .. "/")
        end)
    end

    if o.map_cdda_device then
        fb.register_path_substitution("^cdda://.*", function()
            return fb_utils.absolute_path(mp.get_property("cdda-device", "/dev/cdrom") .. "/")
        end)
    end

    if o.map_archive_paths then
        fb.register_path_substitution("^archive://(.*)|/.*$", function(archive_path)
            archive_path = string.gsub(archive_path, "%%(%x%x)", decode_uri_component)
            return fb_utils.absolute_path(archive_path)
        end)
    end
end

return {
    extensions_list = setup_extensions_list,
    root = setup_root,
    substitutions = setup_substitutions,
}
