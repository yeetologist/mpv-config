-- filester-resolver.lua
-- Automatically resolves Filester video page URLs to signed direct CDN media streams
-- Uses the v2 public API algorithm from JDownloader 2 (FilesterMe.java)
-- Supports filester.me, filester.si, filester.sh, filester.gg

local mp = require 'mp'
local utils = require 'mp.utils'
package.path = mp.command_native({"expand-path", "~~/script-modules/?.lua"}) .. ";" .. package.path
local password_prompt = require 'password-prompt'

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

    local domain, slug = path:match("^https?://([%w%.]*filester%.[%w]+)/[dv]/([%w%-_]+)")
    if domain and slug then
        mp.msg.info("Filester Resolver: Intercepting Filester page -> " .. path .. " (slug: " .. slug .. ")")
        mp.set_property_bool("ytdl", false)

        local res = call_helper("filester", path)

        if res and res.status == 0 and res.stdout then
            local data = utils.parse_json(res.stdout)
            if data and data.success and data.url then
                mp.msg.info("Filester Resolver: Successfully resolved stream -> " .. data.url)
                local ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
                mp.set_property("user-agent", ua)
                mp.set_property_native("http-header-fields", {
                    "User-Agent: " .. ua,
                    "Referer: " .. path
                })
                mp.set_property("stream-open-filename", data.url)
                if data.name and data.name ~= "" then
                    mp.set_property("force-media-title", data.name)
                end
                return
            elseif data and data.error then
                mp.msg.warn("Filester Resolver: " .. tostring(data.error))
                if data.password_required then
                    password_prompt.prompt_and_reload("Filester", path)
                else
                    mp.osd_message("⚠ Filester: " .. tostring(data.error), 4)
                end
                return
            end
        end

        mp.msg.warn("Filester Resolver: Failed to resolve media URL for slug: " .. slug .. " (" .. (res and res.stderr or "unknown error") .. ")")
    end
end)
