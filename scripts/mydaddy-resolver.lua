-- mydaddy-resolver.lua
-- Resolves mydaddy.cc and hqporner.com/hqpornerpro.com video links into direct MP4 streams in MPV.
-- Reference implementation: JD mirror MydaddyCc.java (rev 51213) & HqpornerCom.java (rev 51000).

local mp = require 'mp'
local utils = require 'mp.utils'

local BUN = os.getenv("MPV_BUN") or "bun"
local RESOLVER_MAIN = mp.command_native({"expand-path", "~~/helpers/resolver_main.ts"})

local function call_helper(site, url)
    return mp.command_native({
        name = "subprocess",
        capture_stdout = true,
        capture_stderr = true,
        args = {BUN, RESOLVER_MAIN, site, url}
    })
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or path == "" then return end

    -- Match mydaddy.cc video links, or hqporner / hqpornerpro pages
    local is_mydaddy = path:match("^https?://[%w%.]*mydaddy%.cc/video/[a-z0-9]+")
    local is_hqporner = path:match("^https?://[%w%.]*hqporner%.com/hdporn/[%w%_%-]+%.html")
        or path:match("^https?://[%w%.]*hqpornerpro%.com/[%w%_%-]+")

    if is_mydaddy or is_hqporner then
        local site_label = is_mydaddy and "MyDaddy" or "HQPorner"
        mp.msg.info(site_label .. " Resolver: Intercepting URL -> " .. path)
        mp.set_property_bool("ytdl", false)

        mp.osd_message("⏳ " .. site_label .. ": Resolving stream URL...", 8)

        local res = call_helper("mydaddy", path)

        if res and res.status == 0 and res.stdout and res.stdout ~= "" then
            local data = utils.parse_json(res.stdout)
            if data and data.success and data.url then
                mp.msg.info(site_label .. " Resolver: Resolved direct stream -> " .. data.url)
                mp.set_property("stream-open-filename", data.url)

                if data.name and data.name ~= "" then
                    mp.set_property("force-media-title", data.name)
                end

                if data.referer and data.referer ~= "" then
                    local headers = {
                        "Referer: " .. data.referer,
                        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
                    }
                    mp.set_property_native("http-header-fields", headers)
                end

                mp.osd_message("▶ " .. site_label .. ": " .. (data.name or "Streaming"), 2)
                return
            elseif data and data.error then
                mp.msg.warn(site_label .. " Resolver: Error from helper -> " .. tostring(data.error))
                mp.osd_message("⚠️ " .. site_label .. ": " .. tostring(data.error), 4)
            end
        else
            mp.msg.error(site_label .. " Resolver: Helper process execution failed")
            mp.osd_message("⚠️ " .. site_label .. ": Resolver execution failed", 4)
        end
    end
end)