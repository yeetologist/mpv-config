-- Minimal audio-only history + auto-resume (works with vo=null / terminal-only).
local utils = require("mp.utils")
local msg = require("mp.msg")

local AUDIO_EXT = {
    m4b = true, mp3 = true, m4a = true, opus = true,
    ogg = true, flac = true, wav = true, aac = true,
}
local LOG_PATH = mp.command_native({"expand-path", "~~/audio_history.json"})

local current = nil
local timer = nil

local function fmt_time(sec)
    sec = math.max(0, math.floor(sec or 0))
    return string.format("%02d:%02d:%02d", math.floor(sec / 3600), math.floor((sec % 3600) / 60), sec % 60)
end

local function load_db()
    local f = io.open(LOG_PATH, "r")
    if not f then return {} end
    local raw = f:read("*a")
    f:close()
    return utils.parse_json(raw) or {}
end

local function save_db(db)
    local f, err = io.open(LOG_PATH, "w")
    if not f then
        msg.warn("cannot write " .. LOG_PATH .. ": " .. tostring(err))
        return
    end
    f:write(utils.format_json(db))
    f:close()
end

local function is_audio_file(path)
    local ext = path and path:match("%.([^%.\\/]+)$")
    return ext and AUDIO_EXT[ext:lower()] or false
end

local function save_progress(pos)
    if not current then return end
    pos = pos or mp.get_property_number("time-pos")
    if not pos or pos < 1 then return end
    local dur = mp.get_property_number("duration") or 0
    -- Reset to 0 if finished within last 10s so next play starts fresh.
    if dur > 30 and (dur - pos) < 10 then pos = 0 end

    local db = load_db()
    db[current.key] = {
        path = current.path,
        title = current.title,
        pos = math.floor(pos),
        time = fmt_time(pos),
        duration = fmt_time(dur),
        updated_at = os.date("%Y-%m-%d %H:%M:%S"),
    }
    save_db(db)
end

mp.register_event("file-loaded", function()
    local path = mp.get_property("path")
    if not is_audio_file(path) then
        current = nil
        return
    end
    local abs = utils.join_path(mp.get_property("working-directory") or "", path)
    current = {
        key = abs:lower(),
        path = abs,
        title = mp.get_property("media-title") or mp.get_property("filename") or path,
    }
    local entry = load_db()[current.key]
    if entry and entry.pos and entry.pos > 5 then
        mp.set_property_number("time-pos", entry.pos)
        msg.info(string.format("Resumed %s at %s / %s", current.title, fmt_time(entry.pos), entry.duration or "?"))
    end
    if timer then timer:kill() end
    timer = mp.add_periodic_timer(15, function() save_progress() end)
end)

mp.add_hook("on_unload", 50, function()
    if timer then timer:kill(); timer = nil end
    save_progress()
    current = nil
end)
