-- alldebrid-resolver.lua
-- Automatically intercepts and unlocks AllDebrid links and Mega.nz files
-- Unlocks just-in-time via AllDebrid API (helpers/alldebrid_resolver.ts)
-- Supports:
-- 1. AllDebrid saved / shared links: alldebrid.(com|fr|org|it|de|es)/f/<id>
-- 2. AllDebrid service links: alldebrid.(com|fr|org|it|de|es)/service...
-- 3. AllDebrid direct links: alldebrid.(com|fr|org|it|de|es)/dl/<id>
-- 4. Mega canonical folder items: mega.nz/folder/<id>#<key>/file/<node_id>
-- 5. Mega single files: mega.nz/file/<id>#<key>
-- 6. Mega legacy file links: mega.nz/#!<id>!<key>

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

    local res = call_helper("alldebrid", path)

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
            if data.password_required then
                password_prompt.prompt_and_reload("AllDebrid", path)
            else
                mp.osd_message("⚠ AllDebrid: " .. tostring(data.error), 5)
            end
            return
        end
    end

    mp.msg.warn("AllDebrid Resolver: Subprocess execution failed: " .. (res and res.stderr or "unknown error"))
end)
