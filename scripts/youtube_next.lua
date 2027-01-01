local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")

local BUN = os.getenv("MPV_BUN") or "bun"
local HELPER = mp.command_native({ "expand-path", "~~/helpers/youtube_next.ts" })
local STATE_FILE = mp.command_native({ "expand-path", "~~/state/youtube_next.txt" })

local WATCH_BASE = "https://www.youtube.com/watch?v="
local PRELOAD_TTL_SEC = 1800

local watched_ids = {}
local cache = {}
local in_flight = {}
local preloaded = {}
local preload_in_flight = {}
local fetch_seq = 0
local auto_queued_url = nil
local maybe_preload_next

local function read_enabled_state()
    local f = io.open(STATE_FILE, "r")
    if not f then
        return true
    end
    local val = f:read("*l")
    f:close()
    if val then
        val = val:gsub("%s+", ""):lower()
    end
    return val ~= "off" and val ~= "false" and val ~= "0"
end

local function write_enabled_state(is_on)
    local dir = STATE_FILE:match("^(.*)[/\\][^/\\]+$")
    if dir then
        os.execute(string.format('mkdir "%s" 2>NUL', dir))
    end
    local f = io.open(STATE_FILE, "w")
    if f then
        f:write((is_on and "on" or "off") .. "\n")
        f:close()
    else
        msg.warn("cannot write " .. STATE_FILE)
    end
end

local enabled = read_enabled_state()

local YT_PATTERNS = {
    "youtube%.com/watch%?.*[%?&]v=([%w%-_]+)",
    "youtube%.com/watch%?v=([%w%-_]+)",
    "youtu%.be/([%w%-_]+)",
    "youtube%.com/embed/([%w%-_]+)",
    "youtube%.com/v/([%w%-_]+)",
    "youtube%.com/shorts/([%w%-_]+)",
    "youtube%.com/live/([%w%-_]+)",
    "^ytdl://([%w%-_]+)$",
}

local function extract_video_id(str)
    if type(str) ~= "string" or str == "" then
        return nil
    end
    for _, pat in ipairs(YT_PATTERNS) do
        local id = str:match(pat)
        if id and #id == 11 then
            return id
        end
    end
    return nil
end

local function get_current_video_id()
    local id = extract_video_id(mp.get_property("path")) or extract_video_id(mp.get_property("stream-open-filename"))
    if id then
        return id
    end

    local res = mp.get_property_native("user-data/mpv/ytdl/json-subprocess-result")
    if res and res.stdout then
        local data = utils.parse_json(res.stdout)
        if data and data.extractor_key == "Youtube" and type(data.id) == "string" and #data.id == 11 then
            return data.id
        end
    end
    return nil
end

local function is_on_last_playlist_item()
    local pos = mp.get_property_number("playlist-pos", -1)
    local count = mp.get_property_number("playlist-count", 0)
    return pos >= 0 and count > 0 and pos == count - 1
end

local function get_playlist_video_ids()
    local ids = {}
    local pl = mp.get_property_native("playlist") or {}
    for _, entry in ipairs(pl) do
        local id = extract_video_id(entry.filename)
        if id then
            ids[id] = true
        end
    end
    return ids
end

local function remove_auto_queued_next()
    if not auto_queued_url then
        return false
    end
    local pos = mp.get_property_number("playlist-pos", -1)
    local pl = mp.get_property_native("playlist") or {}
    local next_entry = pos >= 0 and pl[pos + 2] or nil
    local removed = false
    if next_entry and next_entry.filename == auto_queued_url then
        mp.commandv("playlist-remove", pos + 1)
        removed = true
    end
    auto_queued_url = nil
    return removed
end

local function pick_next_unseen(data)
    if not data or type(data.related) ~= "table" then
        return nil
    end
    local pl_ids = get_playlist_video_ids()
    for _, item in ipairs(data.related) do
        if item.id and not watched_ids[item.id] and not pl_ids[item.id] then
            return item
        end
    end
    return nil
end

local function queue_next_from_data(video_id, data)
    if not enabled then
        return
    end
    if get_current_video_id() ~= video_id then
        return
    end
    if not is_on_last_playlist_item() then
        return
    end

    local item = pick_next_unseen(data)
    if not item then
        msg.info("No unseen related YouTube videos left for " .. video_id)
        return
    end

    local url = item.url or (WATCH_BASE .. item.id)
    local title = item.title or item.id
    local ok, err = pcall(function()
        mp.command_native({
            name = "loadfile",
            url = url,
            flags = "append",
            options = { ["force-media-title"] = title },
        })
    end)
    if not ok then
        msg.error("Failed to append Up Next: " .. tostring(err))
        return
    end

    auto_queued_url = url
    mp.osd_message("Up Next: " .. title, 2)
    msg.info("Auto-queued Up Next: " .. title .. " (" .. item.id .. ")")
    maybe_preload_next()
end

local function fetch_related(video_id, callback)
    if cache[video_id] then
        callback(cache[video_id])
        return
    end

    if in_flight[video_id] then
        table.insert(in_flight[video_id], callback)
        return
    end

    in_flight[video_id] = { callback }

    mp.command_native_async({
        name = "subprocess",
        playback_only = false,
        capture_stdout = true,
        capture_stderr = true,
        args = { BUN, HELPER, video_id },
    }, function(success, result, err)
        local cbs = in_flight[video_id] or {}
        in_flight[video_id] = nil

        local parsed = nil
        if success and result and result.status == 0 and result.stdout and result.stdout ~= "" then
            local data = utils.parse_json(result.stdout)
            if data and data.success then
                cache[video_id] = data
                parsed = data
            elseif data and data.error then
                msg.warn("youtube_next helper error: " .. tostring(data.error))
            end
        else
            msg.warn("youtube_next subprocess failed: " .. tostring(err or (result and result.stderr) or "unknown"))
        end

        for _, cb in ipairs(cbs) do
            cb(parsed)
        end
    end)
end

local function build_hint(item)
    local parts = {}
    if item.channel and item.channel ~= "" then
        parts[#parts + 1] = item.channel
    end
    if item.duration and item.duration ~= "" then
        parts[#parts + 1] = item.duration
    end
    if watched_ids[item.id] then
        parts[#parts + 1] = "watched"
    end
    return table.concat(parts, " • ")
end

local function show_related_palette(data)
    if not data or type(data.related) ~= "table" or #data.related == 0 then
        mp.osd_message("No related YouTube videos found", 2)
        return
    end

    local next_pick = pick_next_unseen(data)
    local items = {}
    for _, item in ipairs(data.related) do
        local prefix = (next_pick and item.id == next_pick.id) and "[Up Next] " or ""
        items[#items + 1] = {
            title = prefix .. (item.title or item.id),
            hint = build_hint(item),
            value = { "script-message-to", mp.get_script_name(), "play-related", item.id, item.title or item.id },
        }
    end

    local menu_data = {
        title = "YouTube Related",
        items = items,
        selected_index = 1,
    }
    mp.commandv("script-message-to", "command_palette", "show-command-palette-json", utils.format_json(menu_data))
end

local function open_related()
    local video_id = get_current_video_id()
    if not video_id then
        mp.osd_message("Not a YouTube video", 2)
        return
    end

    if cache[video_id] then
        show_related_palette(cache[video_id])
        return
    end

    mp.osd_message("Loading YouTube related videos...", 2)
    fetch_related(video_id, function(data)
        if get_current_video_id() ~= video_id then
            return
        end
        show_related_palette(data)
    end)
end

local function play_related(video_id, title)
    if not video_id or #video_id ~= 11 then
        return
    end
    remove_auto_queued_next()

    local url = WATCH_BASE .. video_id
    local media_title = (title and title ~= "") and title or video_id
    mp.command_native({
        name = "loadfile",
        url = url,
        flags = "insert-next-play",
        options = { ["force-media-title"] = media_title },
    })
end

local function toggle_auto_queue()
    enabled = not enabled
    write_enabled_state(enabled)

    if not enabled then
        local removed = remove_auto_queued_next()
        mp.osd_message("YouTube Auto-Queue: OFF" .. (removed and " (cleared next)" or ""), 2)
        return
    end

    mp.osd_message("YouTube Auto-Queue: ON", 2)
    local video_id = get_current_video_id()
    if video_id and is_on_last_playlist_item() then
        local my_seq = fetch_seq
        fetch_related(video_id, function(data)
            if my_seq ~= fetch_seq or not data then
                return
            end
            queue_next_from_data(video_id, data)
        end)
    end
end

local function has_fresh_preload(video_id, fmt)
    local entry = preloaded[video_id]
    if not entry then
        return false
    end
    if entry.format ~= fmt then
        return false
    end
    if (mp.get_time() - entry.ts) >= PRELOAD_TTL_SEC then
        preloaded[video_id] = nil
        return false
    end
    return true
end

maybe_preload_next = function(remaining)
    local dur = mp.get_property_number("duration", 0)
    if dur <= 0 then
        return
    end
    local rem = remaining or mp.get_property_number("time-remaining", -1)
    if rem < 0 then
        return
    end
    local threshold = math.min(60, dur * 0.5)
    if rem > threshold then
        return
    end

    local pos = mp.get_property_number("playlist-pos", -1)
    if pos < 0 then
        return
    end
    local pl = mp.get_property_native("playlist") or {}
    local next_entry = pl[pos + 2]
    if not next_entry or not next_entry.filename then
        return
    end

    local next_id = extract_video_id(next_entry.filename)
    if not next_id then
        return
    end

    local fmt = mp.get_property("ytdl-format") or ""
    if has_fresh_preload(next_id, fmt) then
        return
    end

    local key = next_id .. "|" .. fmt
    if preload_in_flight[key] then
        return
    end
    preload_in_flight[key] = true

    local target_url = next_entry.filename
    if not target_url:match("^https?://") then
        target_url = WATCH_BASE .. next_id
    end

    msg.info("Preloading next YouTube video: " .. next_id)
    mp.command_native_async({
        name = "subprocess",
        playback_only = false,
        capture_stdout = true,
        capture_stderr = true,
        args = { BUN, HELPER, "--preload", target_url, fmt },
    }, function(success, result, err)
        preload_in_flight[key] = nil
        if not success or not result or result.status ~= 0 or not result.stdout or result.stdout == "" then
            msg.warn("youtube_next preload failed: " .. tostring(err or (result and result.stderr) or "unknown"))
            return
        end
        local data = utils.parse_json(result.stdout)
        if not data or not data.success or not data.videoUrl then
            msg.warn("youtube_next preload error: " .. tostring(data and data.error or "invalid response"))
            return
        end
        preloaded[next_id] = {
            format = fmt,
            video_url = data.videoUrl,
            audio_url = data.audioUrl,
            title = data.title or next_id,
            info_json = data.infoJson,
            ts = mp.get_time(),
        }
        msg.info(
            "Preloaded next YouTube video: "
                .. (data.title or next_id)
                .. (data.proxied and " [buffered]" or " [direct]")
        )
    end)
end

mp.add_hook("on_load", 9, function()
    local url = mp.get_property("stream-open-filename")
    local vid = extract_video_id(url)
    if not vid then
        return
    end

    local fmt = mp.get_property("ytdl-format") or ""
    if not has_fresh_preload(vid, fmt) then
        return
    end

    local entry = preloaded[vid]
    preloaded[vid] = nil

    mp.set_property("stream-open-filename", entry.video_url)
    if entry.audio_url and entry.audio_url ~= "" then
        mp.set_property_native("file-local-options/audio-files", { entry.audio_url })
    end
    if entry.title and entry.title ~= "" then
        mp.set_property("file-local-options/force-media-title", entry.title)
    end
    mp.set_property_bool("file-local-options/ytdl", false)
    if entry.info_json and entry.info_json ~= "" then
        mp.set_property_native("user-data/mpv/ytdl/json-subprocess-result", {
            status = 0,
            stdout = entry.info_json,
        })
    end
    msg.info("Using preloaded YouTube stream for " .. vid)
end)

mp.observe_property("time-remaining", "number", function(_, val)
    if val then
        maybe_preload_next(val)
    end
end)

mp.register_event("file-loaded", function()
    fetch_seq = fetch_seq + 1
    auto_queued_url = nil

    local video_id = get_current_video_id()
    if not video_id then
        return
    end

    watched_ids[video_id] = true
    local my_seq = fetch_seq

    fetch_related(video_id, function(data)
        if my_seq ~= fetch_seq or not data then
            return
        end
        queue_next_from_data(video_id, data)
    end)
end)

mp.register_script_message("play-related", play_related)
mp.add_key_binding(nil, "open-related", open_related)
mp.add_key_binding(nil, "toggle-auto-queue", toggle_auto_queue)
