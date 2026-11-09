-- turbocr-resolver.lua
-- Automatically resolves turbo.cr (and SaintTo plugin family) video URLs to direct CDN media streams
-- Uses the authoritative /api/sign?v=<id> algorithm from JDownloader 2 (SaintTo.java)
-- Supports:
-- 1. Video watch pages: https://turbo.cr/v/<id>
-- 2. Download pages: https://turbo.cr/d/<id>
-- 3. Embed players: https://turbo.cr/embed/<id> or /e/<id>
-- 4. Download endpoints: https://turbo.cr/api/download.php?file=<id>
-- 5. Direct CDN streams: https://dl*.turbocdn.st/... (injects required Referer)
-- 6. Domains: turbo.cr, turbovid.cr, saint.to, saint2.su, saint2.cr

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

local function is_turbocdn_direct(path)
    if not path or path == "" then return false end
    return path:match("^https?://[%w%.]*turbocdn%.st/") ~= nil
end

local function is_turbocr_url(path)
    if not path or path == "" then return false end

    -- Skip albums (/a/), which are handled by folder-resolver.lua
    if path:match("/a/[%w%-_]+") then return false end

    -- Skip direct CDN storage streams (handled separately)
    if path:match("turbocdn%.st/") then return false end

    local is_match = path:match("^https?://[%w%.]*turbo%.cr/[vde]/[%w%-_]+")
        or path:match("^https?://[%w%.]*turbo%.cr/embed/[%w%-_]+")
        or path:match("^https?://[%w%.]*turbo%.cr/api/download%.php%?file=")
        or path:match("^https?://[%w%.]*turbovid%.cr/[vde]/[%w%-_]+")
        or path:match("^https?://[%w%.]*turbovid%.cr/embed/[%w%-_]+")
        or path:match("^https?://[%w%.]*turbovid%.cr/api/download%.php%?file=")
        or path:match("^https?://[%w%.]*saint%.to/[vde]/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint%.to/embed/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint%.to/api/download%.php%?file=")
        or path:match("^https?://[%w%.]*saint2%.su/[vde]/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.su/embed/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.su/api/download%.php%?file=")
        or path:match("^https?://[%w%.]*saint2%.cr/[vde]/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.cr/embed/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.cr/api/download%.php%?file=")

    return is_match ~= nil
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or path == "" then return end

    -- Direct CDN stream header injection
    if is_turbocdn_direct(path) then
        mp.msg.info("Turbo.cr Resolver: Detected direct turbocdn.st stream -> injecting Referer header")
        local ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
        mp.set_property("user-agent", ua)
        mp.set_property_native("http-header-fields", {
            "User-Agent: " .. ua,
            "Referer: https://turbo.cr/"
        })
        return
    end

    if not is_turbocr_url(path) then return end

    mp.msg.info("Turbo.cr Resolver: Intercepting media URL -> " .. path)

    local helper_script = mp.command_native({"expand-path", "~~/helpers/turbocr_resolver.py"})
    local res = call_helper("turbocr", helper_script, path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("Turbo.cr Resolver: Successfully resolved stream -> " .. data.url)
            mp.set_property_bool("ytdl", false)

            local domain = data.domain or "turbo.cr"
            local ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
            mp.set_property("user-agent", ua)
            -- JD downloads with Referer = the page URL (hoster/SaintTo.java:279-283);
            -- a bare host Referer gets rejected by the CDN's hotlink check.
            mp.set_property_native("http-header-fields", {
                "User-Agent: " .. ua,
                "Referer: " .. path
            })

            mp.set_property("stream-open-filename", data.url)
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            mp.osd_message("▶ turbo.cr: " .. (data.name or "Streaming"), 2)
            return
        elseif data and data.error then
            mp.msg.warn("Turbo.cr Resolver: Error from helper -> " .. tostring(data.error))
            mp.osd_message("⚠️ turbo.cr: " .. tostring(data.error), 4)
        end
    else
        mp.msg.error("Turbo.cr Resolver: Helper process execution failed")
    end
end)
