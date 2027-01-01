local has_rf, rf = pcall(require, "read-file")

local m3u = {
    priority = 100,
    api_version = "1.0.0",
    name = "m3u",
}

local full_paths = {}

function m3u:setup()
    self.register_parseable_extension("m3u")
    self.register_parseable_extension("m3u8")
end

function m3u:can_parse(directory)
    return directory:find("m3u8?/?$") ~= nil
end

function m3u:parse(directory)
    directory = string.gsub(directory, "/$", "")
    local list = {}

    local path = full_paths[directory] or directory
    local playlist
    if has_rf then
        playlist = rf.get_file_handler(path)
    else
        playlist = io.open(path, "r")
    end

    if not playlist then
        return {}, { sorted = true, filtered = true, empty_text = "Could not read filepath" }
    end

    local parent = self.fix_path(path:match("^(.+/[^/]+)/"), true)

    local lines = playlist:read("*a")
    if not has_rf then
        playlist:close()
    end
    if not lines then
        return {}, { sorted = true, filtered = true, empty_text = "Could not read playlist" }
    end

    for item in lines:gmatch("[^%c]+") do
        item = self.fix_path(item)
        local fullpath = self.join_path(parent, item)

        local name = (self.get_protocol(item) and item or fullpath:match("([^/]+)/?$"))
        table.insert(list, { name = name, path = fullpath, type = "file" })
    end
    return list, { filtered = true, sorted = true }
end

return m3u
