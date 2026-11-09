-- fileditch-resolver.lua
-- Resolves and authorizes FileDitch pages and direct CDN streams in MPV (FileDitchCom.java)
-- Supports fileditchfiles.st, fileditchfiles.me, fileditchvids.st, theditch.st, fileditch.com, sunscreenisvital.live

local mp = require 'mp'
local utils = require 'mp.utils'

local PYTHON = os.getenv("MPV_PYTHON") or "python"  -- override when `python` on PATH lacks pycryptodome

-- Prefer the frozen bundle (helpers/bin/resolver.exe): one self-contained binary, no PATH
-- or site-packages dependency. Falls back to the .py helper when no build is present.
local BUNDLE_EXE = mp.command_native({"expand-path", "~~/helpers/bin/resolver.exe"})

local function spawn(args)
    return mp.command_native({
        name = "subprocess",
        capture_stdout = true,
        capture_stderr = true,
        args = args
    })
end

-- A per-process firewall (simplewall) can block a freshly built binary while the Python
-- helper stays allowed, which surfaces as WSAEACCES inside the resolver's JSON. Detect that
-- and retry with the .py helper instead of failing playback.
local function firewall_blocked(res)
    local text = ((res and res.stdout) or "") .. ((res and res.stderr) or "")
    return text:find("WinError 10013", 1, true) ~= nil
        or text:find("forbidden by its access permissions", 1, true) ~= nil
end

local function call_helper(site, script, url)
    local bundle = io.open(BUNDLE_EXE, "rb")
    if not bundle then
        return spawn({PYTHON, script, url})
    end
    bundle:close()
    local res = spawn({BUNDLE_EXE, site, url})
    if firewall_blocked(res) then
        mp.msg.warn("Resolver bundle is blocked by the local firewall; falling back to " .. PYTHON)
        res = spawn({PYTHON, script, url})
    end
    return res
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

            local helper_script = mp.command_native({"expand-path", "~~/helpers/fileditch_resolver.py"})
            local res = call_helper("fileditch", helper_script, path)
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
