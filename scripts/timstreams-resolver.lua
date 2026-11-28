-- timstreams-resolver.lua
-- Resolves tim-streams.com / timst.top / timst.cfd (/watch/...) URLs into HLS streams in MPV.

local mp = require 'mp'
local utils = require 'mp.utils'

local BUN = os.getenv("MPV_BUN") or "bun"
local RESOLVER_MAIN = mp.command_native({"expand-path", "~~/helpers/resolver_main.ts"})

local USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

local DOMAINS = {
    ["tim-streams.com"] = true,
    ["timst.top"] = true,
    ["timst.cfd"] = true,
}

local function call_helper(site, url)
    return mp.command_native({
        name = "subprocess",
        capture_stdout = true,
        capture_stderr = true,
        args = {BUN, RESOLVER_MAIN, site, url}
    })
end

local function is_supported(url)
    local host = url:match("^https?://([^/]+)")
    if not host then return false end
    host = host:lower():gsub(":%d+$", ""):gsub("^www%.", "")
    if not DOMAINS[host] then return false end
    local rest = url:match("^https?://[^/]+(/.*)$") or "/"
    return rest:match("^/watch/.+") ~= nil
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or path == "" then return end
    if not is_supported(path) then return end

    mp.msg.info("TimStreams Resolver: Intercepting URL -> " .. path)
    mp.set_property_bool("ytdl", false)
    mp.osd_message("⏳ TimStreams: Resolving stream URL...", 10)

    local res = call_helper("timstreams", path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("TimStreams Resolver: Resolved stream -> " .. data.url)
            mp.set_property("user-agent", USER_AGENT)
            mp.set_property("stream-open-filename", data.url)

            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end

            mp.osd_message("▶ TimStreams: " .. (data.name or "Streaming"), 2)
            return
        elseif data and data.error then
            mp.msg.warn("TimStreams Resolver: Error from helper -> " .. tostring(data.error))
            mp.osd_message("⚠️ TimStreams: " .. tostring(data.error), 4)
        end
    else
        mp.msg.error("TimStreams Resolver: Helper process execution failed")
        mp.osd_message("⚠️ TimStreams: Resolver execution failed", 4)
    end
end)
