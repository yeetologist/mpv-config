-- filester-resolver.lua
-- Automatically resolves Filester video page URLs to signed direct CDN media streams
-- Uses the v2 public API algorithm from JDownloader 2 (FilesterMe.java)
-- Supports filester.me, filester.si, filester.sh, filester.gg

local mp = require 'mp'
local utils = require 'mp.utils'

local PYTHON = os.getenv("MPV_PYTHON") or "python"  -- override when `python` on PATH lacks pycryptodome

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path then return end

    local domain, slug = path:match("^https?://([%w%.]*filester%.[%w]+)/[dv]/([%w%-_]+)")
    if domain and slug then
        mp.msg.info("Filester Resolver: Intercepting Filester page -> " .. path .. " (slug: " .. slug .. ")")
        mp.set_property_bool("ytdl", false)

        local helper_script = mp.command_native({"expand-path", "~~/helpers/filester_resolver.py"})
        local res = mp.command_native({
            name = "subprocess",
            capture_stdout = true,
            capture_stderr = true,
            args = {PYTHON, helper_script, path}
        })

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
                mp.osd_message("⚠ Filester: " .. tostring(data.error), 4)
                return
            end
        end

        mp.msg.warn("Filester Resolver: Failed to resolve media URL for slug: " .. slug .. " (" .. (res and res.stderr or "unknown error") .. ")")
    end
end)
