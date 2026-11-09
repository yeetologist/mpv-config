-- gofile-resolver.lua
-- Automatically resolves and authorizes Gofile media streams in MPV
-- Injects required accountToken session cookies and Referer headers (GofileIo.java / GoFileIoCrawler.java)
-- Supports:
-- 1. Direct storage URLs: https://store*.gofile.io/download/web/... (or any *.gofile.io/download/...)
-- 2. Browser/Folder handoff (#accountToken=...) & cached token fallback
-- 3. Standalone webpage fallback: https://gofile.io/d/<id>, /?c=<id>, /#download#<id>

local mp = require 'mp'
local utils = require 'mp.utils'

local function get_token_file_path()
    return mp.command_native({"expand-path", "~~/gofile_token.txt"})
end

local function save_token(token)
    if not token or token == "" then return end
    local path = get_token_file_path()
    local f = io.open(path, "w")
    if f then
        f:write(token)
        f:close()
        mp.msg.info("Gofile Resolver: Cached active accountToken to " .. path)
    end
end

local function load_saved_token()
    local path = get_token_file_path()
    local f = io.open(path, "r")
    if f then
        local token = f:read("*all")
        f:close()
        if token and token ~= "" then
            return token:gsub("%s+", "")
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
                mp.msg.info("Gofile Resolver: Using cached accountToken: " .. token:sub(1, 8) .. "...")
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
        local res = mp.command_native({
            name = "subprocess",
            capture_stdout = true,
            capture_stderr = true,
            args = {"python", helper_script, path}
        })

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
