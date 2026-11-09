-- pixeldrain-eu-resolver.lua
-- Automatically redirects Pixeldrain single-file URLs to cdn.pixeldrain.eu.cc
-- Supports all JDownloader 2 Pixeldrain domains:
-- pixeldrain.com, pixeldrain.net, pixeldra.in, pixeldrain.nl, pixeldrain.biz, pixeldrain.tech, pixeldrain.dev, pixeldrain.eu.cc
-- Preserves direct /api/filesystem/ URLs (which stream without speed limits per PixeldrainCom.java:196)
-- Resolves cdn.pixeldrain.eu.cc 302 redirects to direct storage nodes so FFmpeg keeps HTTP Range headers

local mp = require 'mp'

local function is_pixeldrain_domain(url)
    return url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/")
        or url:match("^https?://[%w%.]*pixeldra%.in/")
end

local function extract_pixeldrain_file_id(url)
    return url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/u/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldra%.in/u/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/api/file/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldra%.in/api/file/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/file/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldrain%.com/([%w%-_]+)$")
        or url:match("^https?://[%w%.]*pixeldra%.in/([%w%-_]+)$")
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("stream-open-filename") or mp.get_property("path")
    if not path or not is_pixeldrain_domain(path) then return end

    -- Disable yt-dlp for all Pixeldrain URLs
    mp.set_property_bool("ytdl", false)

    local ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
    mp.set_property("user-agent", ua)

    local browser_headers = {
        "User-Agent: " .. ua,
        "Referer: https://pixeldrain.com/"
    }
    mp.set_property_native("http-header-fields", browser_headers)

    -- Skip lists, folders, or direct /api/filesystem/ streams on official domains
    if not path:match("pixeldrain%.eu%.cc") and (path:match("/l/") or path:match("/d/") or path:match("/filesystem/") or path:match("/list/")) then
        return
    end

    -- 1. If path is a single-file URL on any Pixeldrain domain, rewrite to cdn.pixeldrain.eu.cc
    if not path:match("^https?://[%w%.]*pixeldrain%.eu%.cc/") then
        local file_id = extract_pixeldrain_file_id(path)
        if file_id and not file_id:match("^(api|list|privacy|tos|faq|filesystem|l|d|about|home)$") then
            local rewritten = "https://cdn.pixeldrain.eu.cc/" .. file_id
            mp.msg.info("Pixeldrain EU: Redirecting Pixeldrain file -> " .. rewritten)
            path = rewritten
            mp.set_property("stream-open-filename", rewritten)
        end
    end

    -- 2. Resolve cdn.pixeldrain.eu.cc links to direct storage nodes (supports /<id> and /d/<dir>/<file>)
    if path:match("^https?://cdn%.pixeldrain%.eu%.cc/") then
        mp.msg.info("Pixeldrain EU: Resolving direct storage node for " .. path)

        local res = mp.command_native({
            name = "subprocess",
            capture_stdout = true,
            args = {
                "curl.exe", "-s", "-I",
                "-A", ua,
                "-e", "https://pixeldrain.com/",
                path
            }
        })

        if res and res.stdout then
            local location = res.stdout:match("[Ll]ocation:%s*(https?://[^\r\n]+)")
            if location and location:find("pixeldrain%.eu%.cc") then
                mp.msg.info("Pixeldrain EU: Resolved direct node -> " .. location)
                mp.set_property("stream-open-filename", location)
            end
        end
    end
end)
