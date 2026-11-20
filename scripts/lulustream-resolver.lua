-- lulustream-resolver.lua
-- Resolves LuluStream-family links (/d/, /e/, /embed- and bare-id pages) into HLS streams in MPV.
-- Reference implementation: JD mirror hoster/LulustreamCom.java (rev 53849) on top of
-- XFileSharingProBasic. Domain list mirrors SUPPORTED_DOMAINS in helpers/lulustream_resolver.py.

local mp = require 'mp'
local utils = require 'mp.utils'

local PYTHON = os.getenv("MPV_PYTHON") or "python"

-- Prefer the frozen bundle (helpers/bin/resolver.exe), fallback to Python script
local BUNDLE_EXE = mp.command_native({"expand-path", "~~/helpers/bin/resolver.exe"})

-- The CDN behind the HLS links answers 403 to any non-browser agent, so the player must
-- present this UA as well, not just the resolver process (verified: Lavf UA -> 403).
local USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"

-- LulustreamCom.getPluginDomains()
local LULU_DOMAINS = {
    ["lulustream.com"] = true,
    ["luluvdo.com"] = true,
    ["luluvid.com"] = true,
    ["lulu.st"] = true,
    ["tnmr.org"] = true,
    ["lulu0.ovh"] = true,
    ["luluvdoo.com"] = true,
    ["cdn1.site"] = true,
    ["lulust.com"] = true,
    ["luluvido.com"] = true,
}

local function spawn(args)
    return mp.command_native({
        name = "subprocess",
        capture_stdout = true,
        capture_stderr = true,
        args = args
    })
end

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
        mp.msg.warn("Resolver bundle is blocked by local firewall; falling back to " .. PYTHON)
        res = spawn({PYTHON, script, url})
    end
    return res
end

-- LulustreamCom.getAnnotationPatternPartLulustream(): /d/<id>, /d|e/<12>, /embed[-/]<12>,
-- or a bare 12-char id (optionally followed by /<name>.html).
local function is_lulustream_page(path)
    local rest = path:match("^https?://[^/]+(/.*)$") or "/"
    if rest:match("^/d/[%w]+") or rest:match("^/[de]/[a-z0-9]+") or rest:match("^/embed[-/][a-z0-9]+") then
        return true
    end
    local first = rest:match("^/([^/]+)")
    return first ~= nil and #first == 12 and first:match("^[a-z0-9]+$") ~= nil
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or path == "" then return end

    local host = path:match("^https?://([^/]+)")
    if not host then return end
    host = host:lower():gsub(":%d+$", ""):gsub("^www%.", "")
    if not LULU_DOMAINS[host] then return end
    if not is_lulustream_page(path) then return end

    mp.msg.info("LuluStream Resolver: Intercepting URL -> " .. path)
    mp.set_property_bool("ytdl", false)

    mp.osd_message("⏳ LuluStream: Resolving stream URL...", 8)

    local helper_script = mp.command_native({"expand-path", "~~/helpers/lulustream_resolver.py"})
    local res = call_helper("lulustream", helper_script, path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("LuluStream Resolver: Resolved stream -> " .. data.url)
            mp.set_property("user-agent", USER_AGENT)
            mp.set_property("stream-open-filename", data.url)

            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end

            if data.referer and data.referer ~= "" then
                mp.set_property_native("http-header-fields", {"Referer: " .. data.referer})
            end

            mp.osd_message("▶ LuluStream: " .. (data.name or "Streaming"), 2)
            return
        elseif data and data.error then
            mp.msg.warn("LuluStream Resolver: Error from helper -> " .. tostring(data.error))
            mp.osd_message("⚠️ LuluStream: " .. tostring(data.error), 4)
        end
    else
        mp.msg.error("LuluStream Resolver: Helper process execution failed")
        mp.osd_message("⚠️ LuluStream: Resolver execution failed", 4)
    end
end)