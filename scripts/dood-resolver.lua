-- dood-resolver.lua
-- Resolves DoodStream-family links (/d/ and /e/ pages) into direct MP4 streams in MPV.
-- Reference implementation: JD mirror hoster/DoodstreamCom.java (rev 52693).
-- Domain list mirrors SUPPORTED_DOMAINS in helpers/dood_resolver.py.

local mp = require 'mp'
local utils = require 'mp.utils'

local PYTHON = os.getenv("MPV_PYTHON") or "python"

-- Prefer the frozen bundle (helpers/bin/resolver.exe), fallback to Python script
local BUNDLE_EXE = mp.command_native({"expand-path", "~~/helpers/bin/resolver.exe"})

-- DoodstreamCom.getPluginDomains()
local DOOD_DOMAINS = {
    ["dood.re"] = true,
    ["doods.pro"] = true,
    ["dood.so"] = true,
    ["doodstream.com"] = true,
    ["dood.to"] = true,
    ["doodapi.com"] = true,
    ["dood.watch"] = true,
    ["dood.cx"] = true,
    ["doodstream.co"] = true,
    ["dood.la"] = true,
    ["dood.ws"] = true,
    ["dood.pm"] = true,
    ["dood.sh"] = true,
    ["dood.one"] = true,
    ["dood.tech"] = true,
    ["dood.wf"] = true,
    ["dood.yt"] = true,
    ["dooood.com"] = true,
    ["ds2play.com"] = true,
    ["ds2video.com"] = true,
    ["d0o0d.com"] = true,
    ["do0od.com"] = true,
    ["d0000d.com"] = true,
    ["d000d.com"] = true,
    ["dood.li"] = true,
    ["dood.work"] = true,
    ["dooodster.com"] = true,
    ["vidply.com"] = true,
    ["do7go.com"] = true,
    ["all3do.com"] = true,
    ["doply.net"] = true,
    ["vide0.net"] = true,
    ["vvide0.com"] = true,
    ["d-s.io"] = true,
    ["dsvplay.com"] = true,
    ["myvidplay.com"] = true,
    ["playmogo.com"] = true,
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

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or path == "" then return end

    -- Match /d/<id> (download page) and /e/<id> (embed player) on a DoodStream host
    local host = path:match("^https?://([^/]+)/[dDeE]/[%w%-_]+")
    if not host then return end
    host = host:lower():gsub("^www%.", "")
    if not DOOD_DOMAINS[host] then return end

    mp.msg.info("DoodStream Resolver: Intercepting URL -> " .. path)
    mp.set_property_bool("ytdl", false)

    mp.osd_message("⏳ DoodStream: Resolving stream URL...", 8)

    local helper_script = mp.command_native({"expand-path", "~~/helpers/dood_resolver.py"})
    local res = call_helper("dood", helper_script, path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("DoodStream Resolver: Resolved direct stream -> " .. data.url)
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

            mp.osd_message("▶ DoodStream: " .. (data.name or "Streaming"), 2)
            return
        elseif data and data.error then
            mp.msg.warn("DoodStream Resolver: Error from helper -> " .. tostring(data.error))
            mp.osd_message("⚠️ DoodStream: " .. tostring(data.error), 4)
        end
    else
        mp.msg.error("DoodStream Resolver: Helper process execution failed")
        mp.osd_message("⚠️ DoodStream: Resolver execution failed", 4)
    end
end)