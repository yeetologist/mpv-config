-- cyberfile-resolver.lua
-- Automatically intercepts and resolves Cyberfile (cyberfile.me / cyberfile.su) file links
-- Uses JDownloader 2's YetiShareCore algorithm (/account/ajax/file_details -> download_token)
-- Supports:
-- 1. Standalone file links: https://cyberfile.me/<fuid>
-- 2. Folder playlist JIT links: https://cyberfile.me/<fuid>#fileId=<internal_id>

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

local RESERVED_PATHS = {
    folder = true,
    shared = true,
    account = true,
    upgrade = true,
    faq = true,
    register = true,
    login = true,
    terms = true,
    themes = true,
    plugins = true
}

local function is_cyberfile_candidate(path)
    if not path or path == "" then return false end

    -- Skip already-resolved CDN streams with download_token
    if path:match("download_token=") then return false end

    local host, fuid = path:match("^https?://([%w%.]*cyberfile%.[%a]+)/([%w]+)")
    if not host or not fuid then return false end

    -- Only match root or www domain (skip CDN subdomains like p1.cyberfile.me)
    local clean_host = host:lower():gsub("^www%.", "")
    if clean_host ~= "cyberfile.me" and clean_host ~= "cyberfile.su" then
        return false
    end

    if RESERVED_PATHS[fuid:lower()] then
        return nil
    end

    return clean_host
end

mp.add_hook("on_load", 10, function()
    local path = mp.get_property("path")
    local clean_host = is_cyberfile_candidate(path)
    if not clean_host then return end

    mp.msg.info("Cyberfile Resolver: Intercepting file URL -> " .. path)

    local helper_script = mp.command_native({"expand-path", "~~/helpers/cyberfile_resolver.py"})
    local res = call_helper("cyberfile", helper_script, path)

    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("Cyberfile Resolver: Direct stream resolved -> " .. data.url)
            mp.set_property_bool("ytdl", false)
            -- Cyberfile allows 1 concurrent connection per IP (CyberfileSu.java getMaxChunks=1);
            -- disable playlist prefetching to prevent 429 contention
            mp.set_property_bool("prefetch-playlist", false)

            local ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
            mp.set_property("user-agent", ua)
            mp.set_property_native("http-header-fields", {
                "User-Agent: " .. ua,
                "Referer: https://" .. clean_host .. "/"
            })

            mp.set_property("stream-open-filename", data.url)
            if data.filename and data.filename ~= "" then
                mp.set_property("force-media-title", data.filename)
            end
            mp.osd_message("▶ Cyberfile: " .. (data.filename or "Streaming"), 2)
            return
        elseif data and data.error then
            mp.msg.warn("Cyberfile Resolver: Failed to resolve -> " .. tostring(data.error))
            mp.osd_message("⚠ Cyberfile: " .. tostring(data.error), 4)
            return
        end
    end

    mp.msg.warn("Cyberfile Resolver: Subprocess failed: " .. (res and res.stderr or "unknown error"))
end)
