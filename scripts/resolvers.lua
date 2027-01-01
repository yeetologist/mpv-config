local mp = require("mp")
local utils = require("mp.utils")
package.path = mp.command_native({ "expand-path", "~~/script-modules/?.lua" }) .. ";" .. package.path
local password_prompt = require("password-prompt")
local ok_jd, jd_registry = pcall(require, "jd_registry")
local JD_HOST_MAP = (ok_jd and type(jd_registry) == "table" and jd_registry.HOST_MAP) or {}
local JD_FOLDER_MAP = (ok_jd and type(jd_registry) == "table" and jd_registry.FOLDER_HOST_MAP) or {}
local JD_BROAD_GUARDS = (ok_jd and type(jd_registry) == "table" and jd_registry.BROAD_PATH_GUARDS) or {}
local ok_ad, ad_hosts = pcall(require, "alldebrid_hosts_cache")
local AD_HOST_MAP = (ok_ad and type(ad_hosts) == "table" and ad_hosts.DOMAINS) or {}
local ok_rd, rd_hosts = pcall(require, "realdebrid_hosts_cache")
local RD_HOST_MAP = (ok_rd and type(rd_hosts) == "table" and rd_hosts.DOMAINS) or {}

local BUN = os.getenv("MPV_BUN") or "bun"
local RESOLVER_MAIN = mp.command_native({ "expand-path", "~~/helpers/resolver_main.ts" })
local UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

local stream_proxy_enabled = true

local function headers_list_to_map(header_list)
    local hmap = {}
    if type(header_list) == "table" then
        for _, line in ipairs(header_list) do
            local k, v = tostring(line):match("^%s*([^:]+):%s*(.-)%s*$")
            if k and v and v ~= "" then
                hmap[k] = v
            end
        end
    end
    return hmap
end

local function wrap_stream_url(url, header_list)
    if not stream_proxy_enabled or not url or not url:match("^https?://") then
        return url
    end
    if url:match("^https?://127%.0%.0%.1[:/]") or url:match("^https?://localhost[:/]") then
        return url
    end
    local hjson = utils.format_json(headers_list_to_map(header_list)) or "{}"
    local res = mp.command_native({
        name = "subprocess",
        capture_stdout = true,
        capture_stderr = true,
        args = { BUN, RESOLVER_MAIN, "--stream-wrap", url, hjson },
    })
    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        local data = utils.parse_json(res.stdout)
        if data and data.success and data.url then
            mp.msg.info("Stream Proxy (" .. tostring(data.mode or "range") .. "): " .. url)
            return data.url
        end
    end
    return url
end

mp.add_key_binding(nil, "toggle-stream-proxy", function()
    stream_proxy_enabled = not stream_proxy_enabled
    mp.osd_message("⚡ Multi-conn Stream Proxy: " .. (stream_proxy_enabled and "ON" or "OFF"), 2.5)
    local cur = mp.get_property("path")
    if cur and cur:match("^https?://") then
        local pos = mp.get_property_number("time-pos")
        mp.commandv("loadfile", cur, "replace")
        if pos and pos > 1 then
            local function restore_pos()
                mp.unregister_event(restore_pos)
                mp.commandv("seek", pos, "absolute")
            end
            mp.register_event("file-loaded", restore_pos)
        end
    end
end)

local function call_helper(site, ...)
    local args = { BUN, RESOLVER_MAIN, site }
    for i = 1, select("#", ...) do
        local v = select(i, ...)
        if v ~= nil then
            table.insert(args, tostring(v))
        end
    end
    return mp.command_native({
        name = "subprocess",
        capture_stdout = true,
        capture_stderr = true,
        args = args,
    })
end

local function matches_broad_guard(clean_host, rest)
    local guard = JD_BROAD_GUARDS[clean_host]
    if not guard then
        return true
    end
    return rest:match(guard) ~= nil
end

local function build_headers_list(data)
    local headers = {}
    local has_ua = false
    local has_ref = false
    if type(data.headers) == "table" then
        for k, v in pairs(data.headers) do
            if type(k) == "string" and v ~= nil and tostring(v) ~= "" then
                local kl = k:lower()
                if kl == "user-agent" then
                    has_ua = true
                end
                if kl == "referer" then
                    has_ref = true
                end
                table.insert(headers, k .. ": " .. tostring(v))
            end
        end
    end
    if not has_ref and data.referer and data.referer ~= "" then
        table.insert(headers, "Referer: " .. tostring(data.referer))
    end
    if not has_ua then
        table.insert(headers, "User-Agent: " .. UA)
    end
    return headers
end

local function parse_helper_json(res)
    if res and res.status == 0 and res.stdout and res.stdout ~= "" then
        return utils.parse_json(res.stdout)
    end
    return nil
end

local function handle_error(label, path, data, res, osd_duration)
    if data and data.error then
        mp.msg.warn(label .. " Resolver: " .. tostring(data.error))
        if data.password_required then
            password_prompt.prompt_and_reload(label, path)
        else
            mp.osd_message("⚠ " .. label .. ": " .. tostring(data.error), osd_duration or 4)
        end
    else
        mp.msg.warn(label .. " Resolver: Helper failed (" .. (res and res.stderr or "unknown error") .. ")")
        mp.osd_message("⚠ " .. label .. ": Resolver execution failed", 4)
    end
end

local function jd_fail(label, path, data, res)
    if data and data.password_required then
        return handle_error(label, path, data, res, 4)
    end
    mp.msg.warn(
        label
            .. " Resolver: "
            .. tostring((data and data.error) or (res and res.stderr) or "failed")
            .. " -> yt-dlp fallback"
    )
    mp.osd_message("⚠ " .. label .. " failed, trying yt-dlp...", 3)
end

local TOKEN_TTL = 24 * 60 * 60

local function get_gofile_token_path()
    return mp.command_native({ "expand-path", "~~/gofile_token.txt" })
end

local function save_gofile_token(token)
    if not token or token == "" then
        return
    end
    local f = io.open(get_gofile_token_path(), "w")
    if f then
        f:write(token .. "\n" .. os.time() .. "\n")
        f:close()
    end
end

local function load_gofile_token()
    local p = get_gofile_token_path()
    local f = io.open(p, "r")
    if not f then
        return nil
    end
    local body = f:read("*all")
    f:close()
    local token, stamp = (body or ""):match("([^%s]+)%s*(%d*)")
    if token and token ~= "" then
        local issued = tonumber(stamp)
        if issued and (os.time() - issued) > TOKEN_TTL then
            os.remove(p)
            return nil
        end
        return token
    end
    return nil
end

local function is_pixeldrain_host(url)
    return url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/") or url:match("^https?://[%w%.]*pixeldra%.in/")
end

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

local PPV_DOMAINS = {
    ["ppv.st"] = true,
    ["ppv.tj"] = true,
    ["ppvs.pk"] = true,
    ["ppv.rw"] = true,
    ["ppv.ms"] = true,
    ["ppv.bi"] = true,
    ["ppv.ug"] = true,
}

local TIMSTREAMS_DOMAINS = {
    ["tim-streams.com"] = true,
    ["timst.top"] = true,
    ["timst.cfd"] = true,
}

local CYBERDROP_TLDS = { cr = true, me = true, to = true, cc = true, ch = true }

local CYBERFILE_RESERVED = {
    folder = true,
    shared = true,
    account = true,
    upgrade = true,
    faq = true,
    register = true,
    login = true,
    terms = true,
    themes = true,
    plugins = true,
}

local function is_folder_url(path)
    if is_pixeldrain_host(path) then
        if
            path:match("/l/[%w%-_]+")
            or path:match("/api/list/[%w%-_]+")
            or path:match("/d/[%w%-_]+")
            or path:match("/filesystem/[%w%-_]+")
        then
            return true
        end
    end
    if
        path:match("^https?://[%w%.]*gofile%.io/d/[%w%-_]+")
        or path:match("^https?://[%w%.]*gofile%.io/%?c=[%w%-_]+")
        or path:match("^https?://[%w%.]*gofile%.io/#download#[%w%-_]+")
    then
        return true
    end
    if path:match("^https?://[%w%.]*bunkr%..-/a/[%w%-_]+") or path:match("^https?://[%w%.]*bunkrr%..-/a/[%w%-_]+") then
        return true
    end
    if path:match("^https?://[%w%.]*filester%..-/f/[%w%-_]+") then
        return true
    end
    if
        (
            path:match("^https?://[%w%.]*mega%.[%a%.]+/folder/[%w%-_]+#[%w%-_]+")
            or path:match("^https?://[%w%.]*mega%.[%a%.]+/#F%![%w%-_]+%![%w%-_]+")
        ) and not path:match("/file/")
    then
        return true
    end
    if
        path:match("^https?://[%w%.]*cyberfile%.me/shared/[%w%-_]+")
        or path:match("^https?://[%w%.]*cyberfile%.su/shared/[%w%-_]+")
        or path:match("^https?://[%w%.]*cyberfile%.me/folder/[%w%-_]+")
        or path:match("^https?://[%w%.]*cyberfile%.su/folder/[%w%-_]+")
    then
        return true
    end
    if
        path:match("^https?://[%w%.]*turbo%.cr/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*turbovid%.cr/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint%.to/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.su/a/[%w%-_]+")
        or path:match("^https?://[%w%.]*saint2%.cr/a/[%w%-_]+")
    then
        return true
    end
    if path:match("^https?://[%w%.]*fileditchalbums%.st/[%w]+") then
        return true
    end
    if path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/getMagnet/%d+") then
        return true
    end
    return false
end

mp.add_hook("on_load", 5, function()
    local path = mp.get_property("path")
    if not path or not path:match("^https?://") then
        return
    end

    local start_pos, start_item = path:match("#mpv%-pos=(%d+)|?([^#]*)$")
    local clean_path = (path:gsub("#mpv%-pos=[^#]*$", ""))

    local is_builtin_folder = is_folder_url(clean_path)
    local jd_crawler_id = nil
    if not is_builtin_folder then
        local host = clean_path:match("^https?://([^/]+)")
        if host then
            local clean_host = host:lower():gsub(":%d+$", ""):gsub("^www%.", "")
            local rest = clean_path:match("^https?://[^/]+(/.*)$") or "/"
            local cand = JD_FOLDER_MAP[clean_host]
            if cand and matches_broad_guard(clean_host, rest) then
                jd_crawler_id = cand
            end
        end
    end
    if not is_builtin_folder and not jd_crawler_id then
        return
    end

    path = clean_path
    local label = jd_crawler_id or "Folder"
    mp.msg.info(label .. " Resolver: Intercepting album/folder/crawler link -> " .. path)
    local res = jd_crawler_id and call_helper("jd-crawl", jd_crawler_id, path)
        or call_helper("jd-crawl", "BuiltinFolder", path)
    local data = parse_helper_json(res)

    if data and data.success then
        if data.token and data.token ~= "" then
            save_gofile_token(data.token)
        end
        if data.is_folder and data.playlist_file then
            mp.msg.info(
                label .. " Resolver: Resolved '" .. tostring(data.title) .. "' (" .. tostring(data.count) .. " files)"
            )
            mp.set_property_bool("file-local-options/ytdl", false)
            if path:match("cyberfile%.") then
                mp.set_property_bool("prefetch-playlist", false)
            end
            local sources = mp.get_property_native("user-data/playlist-sources") or {}
            sources[data.playlist_file] = path
            mp.set_property_native("user-data/playlist-sources", sources)
            mp.commandv("loadlist", data.playlist_file, "replace")
            if start_pos then
                local count = mp.get_property_number("playlist-count", 1)
                local idx = math.min(tonumber(start_pos) or 1, count) - 1
                local item = start_item:gsub("%%(%x%x)", function(h)
                    return string.char(tonumber(h, 16))
                end)
                for i = 0, count - 1 do
                    local f = mp.get_property("playlist/" .. i .. "/filename") or ""
                    if item ~= "" and (f == item or (not item:find("?", 1, true) and f:match("^[^?#]*") == item)) then
                        idx = i
                        break
                    end
                end
                if idx > 0 then
                    mp.set_property_number("playlist-pos", idx)
                end
            end
            mp.osd_message("📂 " .. tostring(data.title) .. " (" .. tostring(data.count) .. " items)", 3)
            return
        elseif data.handoff_ytdl and data.url then
            mp.set_property("stream-open-filename", data.url)
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            return
        elseif data.url then
            local headers = build_headers_list(data)
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("user-agent", UA)
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            return
        elseif not data.is_folder and data.files and #data.files > 0 then
            local file = data.files[1]
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("stream-open-filename", file.url)
            if file.name then
                mp.set_property("force-media-title", file.name)
            end
            return
        end
    end
    if jd_crawler_id then
        jd_fail(label, path, data, res)
    else
        handle_error(label, path, data, res, 4)
    end
end)

local function extract_pixeldrain_file_id(url)
    return url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/u/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldra%.in/u/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/api/file/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldra%.in/api/file/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldrain%.[%a%.]+/file/([%w%-_]+)")
        or url:match("^https?://[%w%.]*pixeldrain%.com/([%w%-_]+)$")
        or url:match("^https?://[%w%.]*pixeldra%.in/([%w%-_]+)$")
end

local function handle_pixeldrain(path)
    mp.set_property_bool("file-local-options/ytdl", false)
    mp.set_property("user-agent", UA)
    local headers = { "User-Agent: " .. UA, "Referer: https://pixeldrain.com/" }
    mp.set_property_native("http-header-fields", headers)

    if
        not path:match("pixeldrain%.eu%.cc")
        and (path:match("/l/") or path:match("/d/") or path:match("/filesystem/") or path:match("/list/"))
    then
        return
    end

    if not path:match("^https?://[%w%.]*pixeldrain%.eu%.cc/") then
        local file_id = extract_pixeldrain_file_id(path)
        if file_id and not file_id:match("^(api|list|privacy|tos|faq|filesystem|l|d|about|home)$") then
            path = "https://cdn.pixeldrain.eu.cc/" .. file_id
        end
    end

    if path:match("^https?://cdn%.pixeldrain%.eu%.cc/") then
        mp.set_property("stream-open-filename", wrap_stream_url(path, headers))
    end
end

local function handle_gofile(path)
    if path:match("^https?://[%w%-_%.]*gofile%.io/download/") then
        mp.set_property_bool("file-local-options/ytdl", false)
        local token = path:match("#accountToken=([%w%-_]+)") or path:match("[?&]accountToken=([%w%-_]+)")
        if token then
            save_gofile_token(token)
        else
            token = load_gofile_token()
        end
        local clean_url = path:gsub("#accountToken=.*", ""):gsub("[?&]accountToken=[^&]*", ""):gsub("[?&]$", "")
        local headers = { "Referer: https://gofile.io/", "User-Agent: " .. UA }
        if token and token ~= "" then
            table.insert(headers, "Cookie: accountToken=" .. token)
            table.insert(headers, "Authorization: Bearer " .. token)
        end
        mp.set_property_native("http-header-fields", headers)
        mp.set_property("stream-open-filename", wrap_stream_url(clean_url, headers))
        return true
    end

    if
        path:match("^https?://[%w%-_%.]*gofile%.io/d/[%w%-_]+")
        or path:match("^https?://[%w%-_%.]*gofile%.io/%?c=[%w%-_]+")
        or path:match("^https?://[%w%-_%.]*gofile%.io/#download#[%w%-_]+")
    then
        mp.set_property_bool("file-local-options/ytdl", false)
        local res = call_helper("jd", "GofileIo", path)
        local data = parse_helper_json(res)
        if data and data.url then
            if data.token then
                save_gofile_token(data.token)
            end
            local headers = { "Referer: https://gofile.io/", "User-Agent: " .. UA }
            if data.token and data.token ~= "" then
                table.insert(headers, "Cookie: accountToken=" .. data.token)
                table.insert(headers, "Authorization: Bearer " .. data.token)
            end
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name then
                mp.set_property("force-media-title", data.name)
            end
        else
            handle_error("Gofile", path, data, res, 4)
        end
        return true
    end
    return false
end

mp.add_hook("on_load", 10, function()
    local stream_path = mp.get_property("stream-open-filename") or mp.get_property("path")
    local path = mp.get_property("path")
    if not stream_path or not stream_path:match("^https?://") then
        return
    end

    if is_pixeldrain_host(stream_path) then
        handle_pixeldrain(stream_path)
        return
    end

    if stream_path:find("gofile%.io") and handle_gofile(stream_path) then
        return
    end

    if not path or not path:match("^https?://") then
        return
    end
    local host = path:match("^https?://([^/]+)")
    if not host then
        return
    end
    local clean_host = host:lower():gsub(":%d+$", ""):gsub("^www%.", "")
    local rest = path:match("^https?://[^/]+(/.*)$") or "/"

    if path:match("^https?://[%w%.]*real%-debrid%.com/d/[%w%-_]+") then
        local res = call_helper("jd", "RealDebridCom", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("stream-open-filename", data.url)
            if data.filename and data.filename ~= "" then
                mp.set_property("force-media-title", data.filename)
            end
            local prefix = data.url:match("^[WwXxYy]:") and "⚡ Real-Debrid (WebDAV): " or "🔓 Real-Debrid: "
            mp.osd_message(prefix .. (data.filename or "Unlocked"), 2)
        else
            handle_error("Real-Debrid", path, data, res, 5)
        end
        return
    end

    if
        path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/f/[%w%-_]+")
        or path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/service")
        or path:match("^https?://[%w%.]*alldebrid%.[%a%.]+/dl/[%w%-_]+")
        or path:match("^https?://[%w%.]*mega%.[%a%.]+/folder/[%w%-_]+#[%w%-_]+/file/[%w%-_]+")
        or path:match("^https?://[%w%.]*mega%.[%a%.]+/file/[%w%-_]+#[%w%-_]+")
        or path:match("^https?://[%w%.]*mega%.[%a%.]+/#%![%w%-_]+%![%w%-_]+")
    then
        local res = call_helper("jd", "AllDebridCom", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("stream-open-filename", data.url)
            if data.filename and data.filename ~= "" then
                mp.set_property("force-media-title", data.filename)
            end
            local prefix = data.url:match("^[WwXxYy]:") and "⚡ AllDebrid (WebDAV): " or "🔓 AllDebrid: "
            mp.osd_message(prefix .. (data.filename or "Unlocked"), 2)
        else
            handle_error("AllDebrid", path, data, res, 5)
        end
        return
    end

    if
        path:match("^https?://[%w%.]*bunkr%..-/[fvdi]/[%w%-_%.]+")
        or path:match("^https?://[%w%.]*bunkrr%..-/[fvdi]/[%w%-_%.]+")
        or path:match("^https?://get%.bunkr[%w]*%..-/file/%d+")
        or path:match("^https?://dl%.bunkr[%w]*%..-/file/%d+")
    then
        mp.set_property_bool("file-local-options/ytdl", false)
        local res = call_helper("jd", "Bunkr", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            local headers = { "Referer: https://bunkr.si/", "User-Agent: " .. UA }
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
        else
            handle_error("Bunkr", path, data, res, 4)
        end
        return
    end

    local cd_tld, cd_kind = path:match("^https?://[%w%.]*cyberdrop%.(%a+)/([ef])/[%w]+")
    if cd_tld and cd_kind and CYBERDROP_TLDS[cd_tld] then
        mp.set_property_bool("file-local-options/ytdl", false)
        local res = call_helper("jd", "CyberdropMe", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            local headers = { "User-Agent: " .. UA, "Referer: " .. (data.referer or path) }
            mp.set_property("user-agent", UA)
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
        else
            handle_error("Cyberdrop", path, data, res, 4)
        end
        return
    end

    if (clean_host == "cyberfile.me" or clean_host == "cyberfile.su") and not path:match("download_token=") then
        local fuid = rest:match("^/([%w]+)")
        if fuid and not CYBERFILE_RESERVED[fuid:lower()] then
            local res = call_helper("jd", "CyberfileSu", path)
            local data = parse_helper_json(res)
            if data and data.success and data.url then
                mp.set_property_bool("file-local-options/ytdl", false)
                mp.set_property_bool("prefetch-playlist", false)
                mp.set_property("user-agent", UA)
                mp.set_property_native(
                    "http-header-fields",
                    { "User-Agent: " .. UA, "Referer: https://" .. clean_host .. "/" }
                )
                mp.set_property("stream-open-filename", data.url)
                if data.filename and data.filename ~= "" then
                    mp.set_property("force-media-title", data.filename)
                end
                mp.osd_message("▶ Cyberfile: " .. (data.filename or "Streaming"), 2)
            else
                handle_error("Cyberfile", path, data, res, 4)
            end
            return
        end
    end

    if DOOD_DOMAINS[clean_host] and rest:match("^/[dDeE]/[%w%-_]+") then
        mp.set_property_bool("file-local-options/ytdl", false)
        mp.osd_message("⏳ DoodStream: Resolving stream URL...", 8)
        local res = call_helper("jd", "DoodstreamCom", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            local headers = (data.referer and data.referer ~= "")
                    and { "Referer: " .. data.referer, "User-Agent: " .. UA }
                or { "User-Agent: " .. UA }
            if data.referer and data.referer ~= "" then
                mp.set_property_native("http-header-fields", headers)
            end
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            mp.osd_message("▶ DoodStream: " .. (data.name or "Streaming"), 2)
        else
            handle_error("DoodStream", path, data, res, 4)
        end
        return
    end

    local is_fd_page = path:match("^https?://[%w%.]*fileditch[%w]*%..-/")
        or path:match("^https?://[%w%.]*theditch%..-/")
        or path:match("^https?://[%w%.]*embedditch%..-/")
        or path:match("^https?://[%w%.]*lumitakesomega3daily%..-/")
    local is_fd_cdn = path:match("^https?://[%w%.]*sunscreenisvital%.live/")
    if is_fd_page or is_fd_cdn then
        mp.set_property_bool("file-local-options/ytdl", false)
        local headers = { "Referer: https://fileditchfiles.st/", "User-Agent: " .. UA }
        mp.set_property_native("http-header-fields", headers)
        if is_fd_page then
            mp.osd_message("⏳ FileDitch: Solving verification challenge...", 8)
            local res = call_helper("jd", "FileDitchCom", path)
            local data = parse_helper_json(res)
            if data and data.success and data.url then
                mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
                if data.name and data.name ~= "" then
                    mp.set_property("force-media-title", data.name)
                end
                mp.osd_message("▶ FileDitch: " .. (data.name or "Streaming"), 2)
            else
                handle_error("FileDitch", path, data, res, 4)
            end
        else
            mp.set_property("stream-open-filename", wrap_stream_url(path, headers))
        end
        return
    end

    if path:match("^https?://[%w%.]*filester%.[%w]+/[dv]/[%w%-_]+") then
        mp.set_property_bool("file-local-options/ytdl", false)
        local res = call_helper("jd", "FilesterMe", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            local headers = { "User-Agent: " .. UA, "Referer: " .. path }
            mp.set_property("user-agent", UA)
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
        else
            handle_error("Filester", path, data, res, 4)
        end
        return
    end

    if LULU_DOMAINS[clean_host] then
        local first = rest:match("^/([^/]+)")
        local is_lulu = rest:match("^/d/[%w]+")
            or rest:match("^/[de]/[a-z0-9]+")
            or rest:match("^/embed[-/][a-z0-9]+")
            or (first ~= nil and #first == 12 and first:match("^[a-z0-9]+$") ~= nil)
        if is_lulu then
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.osd_message("⏳ LuluStream: Resolving stream URL...", 8)
            local res = call_helper("jd", "LulustreamCom", path)
            local data = parse_helper_json(res)
            if data and data.success and data.url then
                local headers = (data.referer and data.referer ~= "")
                        and { "Referer: " .. data.referer, "User-Agent: " .. UA }
                    or { "User-Agent: " .. UA }
                mp.set_property("user-agent", UA)
                if data.referer and data.referer ~= "" then
                    mp.set_property_native("http-header-fields", { "Referer: " .. data.referer })
                end
                mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
                if data.name and data.name ~= "" then
                    mp.set_property("force-media-title", data.name)
                end
                mp.osd_message("▶ LuluStream: " .. (data.name or "Streaming"), 2)
            else
                handle_error("LuluStream", path, data, res, 4)
            end
            return
        end
    end

    local is_mydaddy = path:match("^https?://[%w%.]*mydaddy%.cc/video/[a-z0-9]+")
    local is_hqporner = path:match("^https?://[%w%.]*hqporner%.com/hdporn/[%w%_%-]+%.html")
        or path:match("^https?://[%w%.]*hqpornerpro%.com/[%w%_%-]+")
    if is_mydaddy or is_hqporner then
        local label = is_mydaddy and "MyDaddy" or "HQPorner"
        mp.set_property_bool("file-local-options/ytdl", false)
        mp.osd_message("⏳ " .. label .. ": Resolving stream URL...", 8)
        local res = call_helper("jd", "MydaddyCc", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            local headers = (data.referer and data.referer ~= "")
                    and { "Referer: " .. data.referer, "User-Agent: " .. UA }
                or { "User-Agent: " .. UA }
            if data.referer and data.referer ~= "" then
                mp.set_property_native("http-header-fields", headers)
            end
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            mp.osd_message("▶ " .. label .. ": " .. (data.name or "Streaming"), 2)
        else
            handle_error(label, path, data, res, 4)
        end
        return
    end

    if
        (PPV_DOMAINS[clean_host] and rest:match("^/live/.+"))
        or (clean_host == "taifood-blog.asia" and rest:match("^/embed/.+"))
    then
        mp.set_property_bool("file-local-options/ytdl", false)
        mp.osd_message("⏳ PPV: Resolving stream URL...", 10)
        local res = call_helper("jd", "PpvSt", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            mp.set_property("user-agent", UA)
            mp.set_property("stream-open-filename", data.url)
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            if data.referer and data.referer ~= "" then
                mp.set_property_native("http-header-fields", { "Referer: " .. data.referer })
            end
            local uri_name = path:match("^https?://[^/]+/live/([^?#]+)")
                or path:match("^https?://[^/]+/embed/([^?#]+)")
                or ""
            uri_name = uri_name:gsub("^/+", ""):gsub("/+$", "")
            mp.commandv(
                "script-message-to",
                "ppv_chat",
                "set-stream",
                uri_name,
                tostring(data.stream_id or ""),
                data.name or ""
            )
            mp.osd_message("▶ PPV: " .. (data.name or "Streaming"), 2)
        else
            handle_error("PPV", path, data, res, 4)
        end
        return
    end

    if TIMSTREAMS_DOMAINS[clean_host] and rest:match("^/watch/.+") then
        mp.set_property_bool("file-local-options/ytdl", false)
        mp.osd_message("⏳ TimStreams: Resolving stream URL...", 10)
        local res = call_helper("jd", "TimStreams", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            mp.set_property("user-agent", UA)
            mp.set_property("stream-open-filename", data.url)
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            mp.osd_message("▶ TimStreams: " .. (data.name or "Streaming"), 2)
        else
            handle_error("TimStreams", path, data, res, 4)
        end
        return
    end

    if path:match("^https?://[%w%.]*turbocdn%.st/") then
        local headers = { "User-Agent: " .. UA, "Referer: https://turbo.cr/" }
        mp.set_property("user-agent", UA)
        mp.set_property_native("http-header-fields", headers)
        mp.set_property("stream-open-filename", wrap_stream_url(path, headers))
        return
    end
    if
        not path:match("/a/[%w%-_]+")
        and (clean_host == "turbo.cr" or clean_host == "turbovid.cr" or clean_host == "saint.to" or clean_host == "saint2.su" or clean_host == "saint2.cr")
        and (
            rest:match("^/[vde]/[%w%-_]+")
            or rest:match("^/embed/[%w%-_]+")
            or rest:match("^/api/download%.php%?file=")
        )
    then
        local res = call_helper("jd", "SaintTo", path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            local headers = { "User-Agent: " .. UA, "Referer: " .. path }
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("user-agent", UA)
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            mp.osd_message("▶ turbo.cr: " .. (data.name or "Streaming"), 2)
        else
            handle_error("turbo.cr", path, data, res, 4)
        end
        return
    end

    if RD_HOST_MAP[clean_host] and matches_broad_guard(clean_host, rest) then
        local rd_res = call_helper("jd", "RealDebridCom", path)
        local rd_data = parse_helper_json(rd_res)
        if rd_data and rd_data.success and rd_data.url then
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("stream-open-filename", rd_data.url)
            if rd_data.filename and rd_data.filename ~= "" then
                mp.set_property("force-media-title", rd_data.filename)
            end
            local prefix = rd_data.url:match("^[WwXxYy]:") and "⚡ Real-Debrid (WebDAV): " or "🔓 Real-Debrid: "
            mp.osd_message(prefix .. (rd_data.filename or "Unlocked"), 2)
            return
        else
            mp.msg.info(
                "Real-Debrid primary fallback ("
                    .. clean_host
                    .. "): "
                    .. tostring((rd_data and rd_data.error) or "unavailable")
            )
        end
    end

    if AD_HOST_MAP[clean_host] and matches_broad_guard(clean_host, rest) then
        local ad_res = call_helper("jd", "AllDebridCom", path)
        local ad_data = parse_helper_json(ad_res)
        if ad_data and ad_data.success and ad_data.url then
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("stream-open-filename", ad_data.url)
            if ad_data.filename and ad_data.filename ~= "" then
                mp.set_property("force-media-title", ad_data.filename)
            end
            local prefix = ad_data.url:match("^[WwXxYy]:") and "⚡ AllDebrid (WebDAV): " or "🔓 AllDebrid: "
            mp.osd_message(prefix .. (ad_data.filename or "Unlocked"), 2)
            return
        else
            mp.msg.info(
                "AllDebrid dynamic fallback ("
                    .. clean_host
                    .. "): "
                    .. tostring((ad_data and ad_data.error) or "unavailable")
            )
        end
    end

    local jd_plugin_id = JD_HOST_MAP[clean_host]
    if jd_plugin_id and matches_broad_guard(clean_host, rest) then
        mp.osd_message("⏳ " .. jd_plugin_id .. ": Resolving stream URL...", 8)
        local res = call_helper("jd", jd_plugin_id, path)
        local data = parse_helper_json(res)
        if data and data.success and data.url then
            if data.handoff_ytdl then
                mp.set_property("stream-open-filename", data.url)
                if data.name and data.name ~= "" then
                    mp.set_property("force-media-title", data.name)
                end
                return
            end
            local headers = build_headers_list(data)
            mp.set_property_bool("file-local-options/ytdl", false)
            mp.set_property("user-agent", UA)
            mp.set_property_native("http-header-fields", headers)
            mp.set_property("stream-open-filename", wrap_stream_url(data.url, headers))
            if data.name and data.name ~= "" then
                mp.set_property("force-media-title", data.name)
            end
            mp.osd_message("▶ " .. jd_plugin_id .. ": " .. (data.name or "Streaming"), 2)
        else
            jd_fail(jd_plugin_id, path, data, res)
        end
        return
    end
end)
