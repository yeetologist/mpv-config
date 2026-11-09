-- alldebrid-resolver.lua
-- Automatically intercepts and unlocks AllDebrid links and Mega.nz files
-- Unlocks just-in-time via AllDebrid API (helpers/alldebrid_resolver.py)
-- Supports:
-- 1. AllDebrid saved / shared links: alldebrid.(com|fr|org|it|de|es)/f/<id>
-- 2. AllDebrid service links: alldebrid.(com|fr|org|it|de|es)/service...
-- 3. AllDebrid direct links: alldebrid.(com|fr|org|it|de|es)/dl/<id>
-- 4. Mega canonical folder items: mega.nz/folder/<id>#<key>/file/<node_id>
-- 5. Mega single files: mega.nz/file/<id>#<key>
-- 6. Mega legacy file links: mega.nz/#!<id>!<key>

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

local function is_alldebrid_candidate(path)
    if not path or path == "" then return false end

    -- AllDebrid /f/ links (AllDebridCom.java: https?://alldebrid\.com/f/([A-Za-z0-9\-_]+))
    if path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/f/[%w%-_]+") then
        return true
    end

    -- AllDebrid service links
    if path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/service") then
        return true
    end

    -- AllDebrid /dl/ links
    if path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/dl/[%w%-_]+") then
        return true
    end

    -- Mega canonical folder file item
    if path:match("^https?://[%w%.]*mega%.[%a%.]+/folder/[%w%-_]+#[%w%-_]+/file/[%w%-_]+") then
        return true
    end

    -- Mega modern single file item
    if path:match("^https?://[%w%.]*mega%.[%a%.]+/file/[%w%-_]+#[%w%-_]+") then
        return true
    end

    -- Mega legacy single file item
    if path:match("^https?://[%w%.]*mega%.[%a%.]+/#%![%w%-_]+%![%w%-_]+") then
        return true
    end

    return false
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    if not path or not is_alldebrid_candidate(path) then return end

    mp.msg.info("AllDebrid Resolver: Intercepting candidate URL -> " .. path)

    local helper_script = mp.command_native({"expand-path", "~~/helpers/alldebrid_resolver.py"})
    local res = call_helper("alldebrid", helper_script, path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("AllDebrid Resolver: Direct stream unlocked -> " .. data.url)
            mp.set_property_bool("ytdl", false)
            mp.set_property("stream-open-filename", data.url)
            if data.filename and data.filename ~= "" then
                mp.set_property("force-media-title", data.filename)
            end
            if data.url and data.url:match("^[WwXxYy]:") then
                mp.osd_message("⚡ AllDebrid (WebDAV W:): " .. (data.filename or "Ready"), 2)
            else
                mp.osd_message("🔓 AllDebrid: " .. (data.filename or "Unlocked"), 2)
            end
            return
        elseif data and data.error then
            mp.msg.warn("AllDebrid Resolver: Failed to unlock -> " .. tostring(data.error))
            mp.osd_message("⚠ AllDebrid: " .. tostring(data.error), 5)
            return
        end
    end

    mp.msg.warn("AllDebrid Resolver: Subprocess execution failed: " .. (res and res.stderr or "unknown error"))
end)
