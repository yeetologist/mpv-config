-- bunkr-resolver.lua
-- Automatically resolves Bunkr single-file URLs to signed direct CDN media streams
-- Uses the JDownloader 2 signing algorithm (Bunkr.java & BunkrAlbum.java)
-- Supports:
-- 1. Standard single-file pages: bunkr.*/(f|v|d|i)/<slug>, bunkrr.*/(f|v|d|i)/<slug>
-- 2. Direct nextStep file pages: (get|dl).bunkr.../file/<id>

local mp = require 'mp'
local utils = require 'mp.utils'

local BUN = os.getenv("MPV_BUN") or "bun"
local RESOLVER_MAIN = mp.command_native({"expand-path", "~~/helpers/resolver_main.ts"})

-- A per-process firewall (simplewall) can block a freshly built binary while the Python
-- helper stays allowed, which surfaces as WSAEACCES inside the resolver's JSON. Detect that
-- and retry with the .py helper instead of failing playback.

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
    if not path then return end

    local is_bunkr = path:match("^https?://[%w%.]*bunkr%..-/[fvdi]/[%w%-_%.]+")
        or path:match("^https?://[%w%.]*bunkrr%..-/[fvdi]/[%w%-_%.]+")
        or path:match("^https?://get%.bunkr[%w]*%..-/file/%d+")
        or path:match("^https?://dl%.bunkr[%w]*%..-/file/%d+")

    if is_bunkr then
        mp.msg.info("Bunkr Resolver: Intercepting Bunkr page -> " .. path)
        mp.set_property_bool("ytdl", false)

        local res = call_helper("bunkr", path)

        if res and res.status == 0 and res.stdout then
            local data = utils.parse_json(res.stdout)
            if data and data.success and data.url then
                mp.msg.info("Bunkr Resolver: Successfully resolved stream -> " .. data.url)

                local headers = {
                    "Referer: https://bunkr.si/",
                    "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
                }
                mp.set_property_native("http-header-fields", headers)
                mp.set_property("stream-open-filename", data.url)
                if data.name and data.name ~= "" then
                    mp.set_property("force-media-title", data.name)
                end
                return
            elseif data and data.error then
                mp.msg.warn("Bunkr Resolver: " .. tostring(data.error))
                mp.osd_message("⚠ Bunkr: " .. tostring(data.error), 4)
                return
            end
        end

        mp.msg.warn("Bunkr Resolver: Failed to resolve media URL for " .. path .. " (" .. (res and res.stderr or "unknown error") .. ")")
    end
end)
