-- gofile-resolver.lua
-- Automatically resolves and authorizes Gofile media streams in MPV
-- Injects required accountToken session cookies and Referer headers (GofileIo.java / GoFileIoCrawler.java)
-- Supports:
-- 1. Direct storage URLs: https://store*.gofile.io/download/web/... (or any *.gofile.io/download/...)
-- 2. Browser/Folder handoff (#accountToken=...) & cached token fallback
-- 3. Standalone webpage fallback: https://gofile.io/d/<id>, /?c=<id>, /#download#<id>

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

local function get_token_file_path()
    return mp.command_native({"expand-path", "~~/gofile_token.txt"})
end

local TOKEN_TTL = 24 * 60 * 60  -- an anonymous gofile token is disposable; stop keeping it forever

local function save_token(token)
    if not token or token == "" then return end
    local path = get_token_file_path()
    local f = io.open(path, "w")
    if f then
        -- token + issue time, so a stale one is ignored instead of persisted indefinitely
        f:write(token .. "\n" .. os.time() .. "\n")
        f:close()
        mp.msg.info("Gofile Resolver: Cached accountToken (24h lifetime)")
    end
end

local function load_saved_token()
    local path = get_token_file_path()
    local f = io.open(path, "r")
    if f then
        local body = f:read("*all")
        f:close()
        local token, stamp = (body or ""):match("([^%s]+)%s*(%d*)")
        if token and token ~= "" then
            local issued = tonumber(stamp)
            if issued and (os.time() - issued) > TOKEN_TTL then
                mp.msg.info("Gofile Resolver: cached token expired, requesting a fresh one")
                os.remove(path)
                return nil
            end
            return token
        end
    end
    return nil
end

mp.add_hook("on_load", 10, function()
    -- Check stream-open-filename first (in case folder-resolver rewrote a single-file /d/ URL)
    local path = mp.get_property("stream-open-filename") or mp.get_property("path")
    if not path then return end

    -- 1. Direct storage download / stream URL (e.g. https://store*.gofile.io/download/...)
    if path:match("^https?://[%w%-_%.]*gofile%.io/download/") then
        mp.msg.info("Gofile Resolver: Intercepting storage stream -> " .. path)
        mp.set_property_bool("ytdl", false)

        local token = path:match("#accountToken=([%w%-_]+)")
            or path:match("[?&]accountToken=([%w%-_]+)")

        if token then
            save_token(token)
        else
            token = load_saved_token()
            if token then
                mp.msg.info("Gofile Resolver: Using cached accountToken")
            end
        end

        local clean_url = path:gsub("#accountToken=.*", "")
        clean_url = clean_url:gsub("[?&]accountToken=[^&]*", "")
        clean_url = clean_url:gsub("[?&]$", "")

        local headers = {
            "Referer: https://gofile.io/",
            "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
        }

        if token and token ~= "" then
            table.insert(headers, "Cookie: accountToken=" .. token)
            table.insert(headers, "Authorization: Bearer " .. token)
        end

        mp.set_property_native("http-header-fields", headers)
        mp.set_property("stream-open-filename", clean_url)
        mp.msg.info("Gofile Resolver: Authorized headers configured for " .. clean_url)
        return
    end

    -- 2. Fallback if URL is still an unresolved Gofile webpage link
    if path:match("^https?://[%w%-_%.]*gofile%.io/d/[%w%-_]+")
        or path:match("^https?://[%w%-_%.]*gofile%.io/%?c=[%w%-_]+")
        or path:match("^https?://[%w%-_%.]*gofile%.io/#download#[%w%-_]+") then
        mp.msg.info("Gofile Resolver: Headless resolving webpage link -> " .. path)
        mp.set_property_bool("ytdl", false)

        local helper_script = mp.command_native({"expand-path", "~~/helpers/gofile_resolver.py"})
        local res = call_helper("gofile", helper_script, path)

        if res and res.status == 0 and res.stdout then
            local data = utils.parse_json(res.stdout)
            if data and data.url then
                mp.msg.info("Gofile Resolver: Successfully resolved stream -> " .. data.url)
                local token = data.token
                if token then save_token(token) end

                local headers = {
                    "Referer: https://gofile.io/",
                    "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
                }
                if token and token ~= "" then
                    table.insert(headers, "Cookie: accountToken=" .. token)
                    table.insert(headers, "Authorization: Bearer " .. token)
                end

                mp.set_property_native("http-header-fields", headers)
                mp.set_property("stream-open-filename", data.url)
                if data.name then
                    mp.set_property("force-media-title", data.name)
                end
                return
            end
        end
        mp.msg.error("Gofile Resolver: Headless resolution failed: " .. (res and res.stderr or "unknown error"))
    end
end)
