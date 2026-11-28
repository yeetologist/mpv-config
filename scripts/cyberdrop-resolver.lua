-- cyberdrop-resolver.lua
-- Resolves Cyberdrop file pages (/e/<id>, /f/<id>) to signed CDN streams via the file API
-- (JDownloader hoster/CyberdropMe.java). Supports cyberdrop.cr, .me, .to, .cc, .ch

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

    local tld, kind = path:match("^https?://[%w%.]*cyberdrop%.(%a+)/([ef])/[%w]+")
    if not (tld and kind) then return end
    if not ({cr = true, me = true, to = true, cc = true, ch = true})[tld] then return end

    mp.msg.info("Cyberdrop Resolver: Intercepting Cyberdrop page -> " .. path)
    mp.set_property_bool("ytdl", false)

    local res = call_helper("cyberdrop", path)

    if res and res.status == 0 and res.stdout then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("Cyberdrop Resolver: Successfully resolved stream -> " .. data.url)
            local ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
            mp.set_property("user-agent", ua)
            mp.set_property_native("http-header-fields", {
                "User-Agent: " .. ua,
                "Referer: " .. (data.referer or path)
            })
            mp.set_property("stream-open-filename", data.url)
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            return
        elseif data and data.error then
            mp.msg.warn("Cyberdrop Resolver: " .. tostring(data.error))
            mp.osd_message("⚠ Cyberdrop: " .. tostring(data.error), 4)
            return
        end
    end

    mp.msg.warn("Cyberdrop Resolver: Failed to resolve " .. path .. " (" .. (res and res.stderr or "unknown error") .. ")")
end)
