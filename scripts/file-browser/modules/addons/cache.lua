local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")

local fb = require("file-browser")

local cacheParser = {
    name = "cache",
    priority = 0,
    api_version = "1.9",
}

local cache = {}

local pending_parses = {}

local function clear_cache(directories)
    if directories then
        msg.debug("clearing cache for", #directories, "directorie(s)")
        for _, dir in ipairs(directories) do
            if cache[dir] then
                msg.trace("clearing cache for", dir)
                cache[dir].timeout:kill()
                cache[dir] = nil
            end
        end
    else
        msg.debug("clearing cache")
        for _, entry in pairs(cache) do
            entry.timeout:kill()
        end
        cache = {}
    end
end

local prev_directory = ""

function cacheParser:can_parse(directory, parse_state)
    if parse_state.properties.cache and parse_state.properties.cache.use ~= nil then
        if parse_state.source == "browser" then
            prev_directory = directory
        end
        return parse_state.properties.cache.use
    end

    if parse_state.source == "script-message" then
        return false
    end
    if not fb.get_opt("cache") or directory == "" then
        return false
    end

    if parse_state.source == "browser" then
        if prev_directory == directory then
            clear_cache({ directory })
        end
        prev_directory = directory
    end

    return true
end

function cacheParser:parse(directory)
    if cache[directory] then
        msg.verbose("fetching", directory, "contents from cache")
        cache[directory].timeout:kill()
        cache[directory].timeout:resume()
        return cache[directory].list, cache[directory].opts
    end

    local list, opts

    if not pending_parses[directory] then
        pending_parses[directory] = {}
        list, opts = self:defer(directory)

        local pending = pending_parses[directory]

        pending_parses[directory] = nil
        if pending and #pending > 0 then
            msg.debug("resuming", #pending, "pending parses for", directory)
            for _, cb in ipairs(pending) do
                cb(list, opts)
            end
        end
    else
        msg.debug("parse for", directory, "already running - waiting for other parse to finish...")
        local callback = fb.coroutine.callback(50)
        table.insert(pending_parses[directory], callback)

        local completed
        completed, list, opts = coroutine.yield()

        if not completed then
            if pending_parses[directory] then
                for i, cb in ipairs(pending_parses[directory]) do
                    if cb == callback then
                        table.remove(pending_parses[directory], i)
                        break
                    end
                end
            end

            return
        end
    end

    if not list then
        return
    end

    if not cache[directory] then
        msg.debug("storing", directory, "contents in cache")
        cache[directory] = {
            list = list,
            opts = opts,
            timeout = mp.add_timeout(120, function()
                cache[directory] = nil
            end),
        }
    end

    return list, opts
end

cacheParser.keybinds = {
    {
        key = "Ctrl+Shift+r",
        name = "clear",
        command = function()
            clear_cache()
            fb.rescan()
        end,
    },
}

mp.register_script_message("cache/clear", function(dirs)
    if not dirs then
        return clear_cache()
    end

    local directories = utils.parse_json(dirs)
    if not directories then
        msg.error("unable to parse", dirs)
    end

    clear_cache(directories)
end)

return cacheParser
