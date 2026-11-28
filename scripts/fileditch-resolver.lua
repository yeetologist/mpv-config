-- fileditch-resolver.lua
-- Resolves and authorizes FileDitch pages and direct CDN streams in MPV (FileDitchCom.java)
-- Supports fileditchfiles.st, fileditchfiles.me, fileditchvids.st, theditch.st, fileditch.com, sunscreenisvital.live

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
    if not path or path == "" then return end

    local is_fileditch_page = path:match("^https?://[%w%.]*fileditch[%w]*%..-/")
        or path:match("^https?://[%w%.]*theditch%..-/")
        or path:match("^https?://[%w%.]*embedditch%..-/")             -- FileDitchCom getPluginDomains()
        or path:match("^https?://[%w%.]*lumitakesomega3daily%..-/")   -- same list, 2026 mirror
    local is_fileditch_cdn = path:match("^https?://[%w%.]*sunscreenisvital%.live/")

    if is_fileditch_page or is_fileditch_cdn then
        mp.msg.info("FileDitch Resolver: Intercepting FileDitch URL -> " .. path)
        mp.set_property_bool("ytdl", false)

        local headers = {
            "Referer: https://fileditchfiles.st/",
            "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
        }
        mp.set_property_native("http-header-fields", headers)

        -- If URL is a FileDitch landing page, solve WebAssembly verification and extract direct stream
        if is_fileditch_page then
            mp.osd_message("⏳ FileDitch: Solving verification challenge...", 8)

            local res = call_helper("fileditch", path)
            if res and res.status == 0 and res.stdout and res.stdout ~= "" then
                local data = utils.parse_json(res.stdout)
                if data and data.success and data.url then
                    mp.msg.info("FileDitch Resolver: Resolved direct CDN stream -> " .. data.url)
                    mp.set_property("stream-open-filename", data.url)
                    if data.name and data.name ~= "" then
                        mp.set_property("force-media-title", data.name)
                    end
                    mp.osd_message("▶ FileDitch: " .. (data.name or "Streaming"), 2)
                    return
                elseif data and data.error then
                    mp.msg.warn("FileDitch Resolver: Error from helper -> " .. tostring(data.error))
                    mp.osd_message("⚠️ FileDitch: " .. tostring(data.error), 4)
                end
            else
                mp.msg.error("FileDitch Resolver: Helper process execution failed")
                mp.osd_message("⚠️ FileDitch: Resolver execution failed", 4)
            end
        end
    end
end)
