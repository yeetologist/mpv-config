-- mydaddy-resolver.lua
-- Resolves mydaddy.cc and hqporner.com/hqpornerpro.com video links into direct MP4 streams in MPV.
-- Reference implementation: JD mirror MydaddyCc.java (rev 51213) & HqpornerCom.java (rev 51000).

local mp = require 'mp'
local utils = require 'mp.utils'

local PYTHON = os.getenv("MPV_PYTHON") or "python"

-- Prefer the frozen bundle (helpers/bin/resolver.exe), fallback to Python script
local BUNDLE_EXE = mp.command_native({"expand-path", "~~/helpers/bin/resolver.exe"})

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

    -- Match mydaddy.cc video links, or hqporner / hqpornerpro pages
    local is_mydaddy = path:match("^https?://[%w%.]*mydaddy%.cc/video/[a-z0-9]+")
    local is_hqporner = path:match("^https?://[%w%.]*hqporner%.com/hdporn/[%w%_%-]+%.html")
        or path:match("^https?://[%w%.]*hqpornerpro%.com/[%w%_%-]+")

    if is_mydaddy or is_hqporner then
        local site_label = is_mydaddy and "MyDaddy" or "HQPorner"
        mp.msg.info(site_label .. " Resolver: Intercepting URL -> " .. path)
        mp.set_property_bool("ytdl", false)

        mp.osd_message("⏳ " .. site_label .. ": Resolving stream URL...", 8)

        local helper_script = mp.command_native({"expand-path", "~~/helpers/mydaddy_resolver.py"})
        local res = call_helper("mydaddy", helper_script, path)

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