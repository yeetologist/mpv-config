-- folder-resolver.lua
-- Automatically resolves multi-file folders, lists, and albums into MPV playlists
-- Runs at priority 5 so folders are expanded before single-file hooks run
-- Supports (JDownloader 2 parity):
-- 1. Pixeldrain Lists & Filesystems: pixeldrain.(com|net|nl|biz|tech|dev|eu.cc)/l/<id>, /d/<path>, pixeldra.in/...
-- 2. Gofile Folders: gofile.io/d/<id>, gofile.io/?c=<id>, gofile.io/#download#<id>
-- 3. Bunkr Albums: bunkr.*/a/<album_id>, bunkrr.*/a/<album_id>
-- 4. Filester Folders: filester.(me|si|sh|gg)/f/<folder_id>
-- 5. Mega Folders: mega.(nz|co.nz)/folder/<id>#<key>[/folder/<sub_id>], mega.nz/#F!<id>!<key>
-- 6. Cyberfile Shared & Folders: cyberfile.(me|su)/shared/<id>, cyberfile.(me|su)/folder/<id>
-- 7. FileDitch Albums: fileditchalbums.st/<album_id> (items play via fileditch-resolver.lua)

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

local function is_pixeldrain_host(path)
    return path:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/")
        or path:match("^https?://[%w%.]*pixeldra%.in/")
end

local function is_folder_url(path)
    if not path or path == "" then return false end

    -- Pixeldrain lists or directory trees (/l/, /api/list/, /d/, /filesystem/)
    if is_pixeldrain_host(path) then
        if path:match("/l/[%w%-_]+")
            or path:match("/api/list/[%w%-_]+")
            or path:match("/d/[%w%-_]+")
            or path:match("/filesystem/[%w%-_]+") then
            return true
        end
    end

    -- Gofile folders / content IDs (/d/, /?c=, /#download#)
    if path:match("^https?://[%w%.]*gofile%.io/d/[%w%-_]+")
        or path:match("^https?://[%w%.]*gofile%.io/%?c=[%w%-_]+")
        or path:match("^https?://[%w%.]*gofile%.io/#download#[%w%-_]+") then
        return true
    end

    -- Bunkr albums
    if path:match("^https?://[%w%.]*bunkr%..-/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*bunkrr%..-/a/[%w%-_]+") then
        return true
    end

    -- Filester folders
    if path:match("^https?://[%w%.]*filester%..-/f/[%w%-_]+") then
        return true
    end

    -- Mega folders (excluding individual file links inside folders)
    if (path:match("^https?://[%w%.]*mega%.[%a%.]+/folder/[%w%-_]+#[%w%-_]+")
        or path:match("^https?://[%w%.]*mega%.[%a%.]+/#F%![%w%-_]+%![%w%-_]+")) then
        if not path:match("/file/") then
            return true
        end
    end

    -- Cyberfile folders and shared links
    if (path:match("^https?://[%w%.]*cyberfile%.me/shared/[%w%-_]+")
        or path:match("^https?://[%w%.]*cyberfile%.su/shared/[%w%-_]+")
        or path:match("^https?://[%w%.]*cyberfile%.me/folder/[%w%-_]+")
        or path:match("^https?://[%w%.]*cyberfile%.su/folder/[%w%-_]+")) then
        return true
    end

    -- turbo.cr / SaintTo albums (/a/<album_id>)
    if (path:match("^https?://[%w%.]*turbo%.cr/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*turbovid%.cr/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint%.to/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.su/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.cr/a/[%w%-_]+")) then
        return true
    end

    -- FileDitch albums (fileditchalbums.st/<10-char id>); items are fileditchvids.st pages
    if path:match("^https?://[%w%.]*fileditchalbums%.st/[%w]+") then
        return true
    end

    -- AllDebrid magnet folders (/getMagnet/<id>)
    if path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/getMagnet/%d+") then
        return true
    end

    return false
end

mp.add_hook("on_load", 5, function()
    local path = mp.get_property("path")
    if not path or not is_folder_url(path) then return end

    -- "#mpv-pos=N" is added by SimpleHistory: start the album at entry N
    local start_pos, start_item = path:match("#mpv%-pos=(%d+)|?([^#]*)$")
    path = (path:gsub("#mpv%-pos=[^#]*$", ""))

    mp.msg.info("Folder Resolver: Intercepting album/folder link -> " .. path)

    local helper_script = mp.command_native({"expand-path", "~~/helpers/folder_resolver.py"})
    local res = call_helper("folder", helper_script, path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success then
            -- Cache Gofile token if issued
            if data.token and data.token ~= "" then
                local token_file = mp.command_native({"expand-path", "~~/gofile_token.txt"})
                local f = io.open(token_file, "w")
                if f then
                    -- token + issue time (see gofile-resolver.lua); never kept indefinitely
                    f:write(data.token .. "\n" .. os.time() .. "\n")
                    f:close()
                end
            end

            if data.is_folder and data.playlist_file then
                mp.msg.info("Folder Resolver: Successfully resolved folder -> '" .. tostring(data.title) .. "' (" .. tostring(data.count) .. " files)")
                mp.set_property_bool("ytdl", false)
                if path:match("cyberfile%.") then
                    mp.set_property_bool("prefetch-playlist", false)
                end
                -- remember which album this temp playlist came from (read by SimpleHistory)
                local sources = mp.get_property_native("user-data/playlist-sources") or {}
                sources[data.playlist_file] = path
                mp.set_property_native("user-data/playlist-sources", sources)
                mp.commandv("loadlist", data.playlist_file, "replace")
                if start_pos then
                    local count = mp.get_property_number("playlist-count", 1)
                    local idx = math.min(tonumber(start_pos), count) - 1
                    local item = start_item:gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)
                    for i = 0, count - 1 do
                        local f = mp.get_property("playlist/" .. i .. "/filename") or ""
                        -- exact, or the query-less form SimpleHistory saves for tokenized URLs
                        if item ~= "" and (f == item or (not item:find("?", 1, true) and f:match("^[^?#]*") == item)) then idx = i break end
                    end
                    if idx > 0 then mp.set_property_number("playlist-pos", idx) end
                end
                mp.osd_message("📂 " .. tostring(data.title) .. " (" .. tostring(data.count) .. " videos)", 3)
                return
            elseif not data.is_folder and data.files and #data.files > 0 then
                -- Single file inside Gofile / Pixeldrain
                local file = data.files[1]
                mp.msg.info("Folder Resolver: Single file resolved -> " .. file.url)
                mp.set_property_bool("ytdl", false)
                mp.set_property("stream-open-filename", file.url)
                if file.name then
                    mp.set_property("force-media-title", file.name)
                end
                return
            end
        elseif data and data.error then
            mp.msg.warn("Folder Resolver: " .. tostring(data.error))
            mp.osd_message("⚠ Folder: " .. tostring(data.error), 4)
            return
        end
    end

    mp.msg.warn("Folder Resolver: Could not extract folder contents for " .. path .. ": " .. (res and res.stderr or "unknown error"))
end)
