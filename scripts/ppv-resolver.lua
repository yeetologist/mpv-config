-- ppv-resolver.lua
-- Resolves ppv.st (/live/...) and taifood-blog.asia (/embed/...) URLs into HLS streams in MPV.

local mp = require 'mp'
local utils = require 'mp.utils'

local BUN = os.getenv("MPV_BUN") or "bun"
local RESOLVER_MAIN = mp.command_native({"expand-path", "~~/helpers/resolver_main.ts"})

local USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

local PPV_DOMAINS = {
    ["ppv.st"] = true,
    ["ppv.tj"] = true,
    ["ppvs.pk"] = true,
    ["ppv.rw"] = true,
    ["ppv.ms"] = true,
    ["ppv.bi"] = true,
    ["ppv.ug"] = true,
}

local EMBED_DOMAINS = {
    ["taifood-blog.asia"] = true,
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
    local rest = url:match("^https?://[^/]+(/.*)$") or "/"
    if PPV_DOMAINS[host] then
        return rest:match("^/live/.+") ~= nil
    end
    if EMBED_DOMAINS[host] then
        return rest:match("^/embed/.+") ~= nil
    end
    return false
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or path == "" then return end
    if not is_supported(path) then return end

    mp.msg.info("PPV Resolver: Intercepting URL -> " .. path)
    mp.set_property_bool("ytdl", false)
    mp.osd_message("⏳ PPV: Resolving stream URL...", 10)

    local res = call_helper("ppv", path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("PPV Resolver: Resolved stream -> " .. data.url)
            mp.set_property("user-agent", USER_AGENT)
            mp.set_property("stream-open-filename", data.url)

            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end

            if data.referer and data.referer ~= "" then
                mp.set_property_native("http-header-fields", {"Referer: " .. data.referer})
            end

            local uri_name = path:match("^https?://[^/]+/live/([^?#]+)") or path:match("^https?://[^/]+/embed/([^?#]+)") or ""
            uri_name = uri_name:gsub("^/+", ""):gsub("/+$", "")
            mp.commandv("script-message-to", "ppv_chat", "set-stream", uri_name, tostring(data.stream_id or ""), data.name or "")

            mp.osd_message("▶ PPV: " .. (data.name or "Streaming"), 2)
            return
        elseif data and data.error then
            mp.msg.warn("PPV Resolver: Error from helper -> " .. tostring(data.error))
            mp.osd_message("⚠️ PPV: " .. tostring(data.error), 4)
        end
    else
        mp.msg.error("PPV Resolver: Helper process execution failed")
        mp.osd_message("⚠️ PPV: Resolver execution failed", 4)
    end
end)
