-- profile_cycle.lua — persistent profile cycling.
-- ALT+p cycles: high-quality -> low-power -> high-quality ...
-- The chosen profile is saved to ~~state/profile_cycle.txt and re-applied
-- on every mpv launch (persistence). Works for video; audio-only files keep
-- their zero-GPU profile regardless.
--
-- State file holds one profile name. Delete it to reset to config default.

local mp = require("mp")

local PROFILES = { "high-quality", "low-power" }
local STATE = mp.command_native({ "expand-path", "~~/state/profile_cycle.txt" })

local current = nil

local function read_state()
    local f = io.open(STATE, "r")
    if not f then return nil end
    local name = f:read("*l")
    f:close()
    if name then name = name:gsub("%s+", "") end
    for _, p in ipairs(PROFILES) do
        if name == p then return name end
    end
    return nil
end

local function write_state(name)
    local dir = STATE:match("^(.*)[/\\][^/\\]+$")
    if dir then
        os.execute(string.format('mkdir "%s" 2>NUL', dir))
    end
    local f = io.open(STATE, "w")
    if f then
        f:write(name .. "\n")
        f:close()
    else
        mp.msg.warn("cannot write " .. STATE)
    end
end

local function apply(name, announce)
    mp.commandv("apply-profile", name)
    current = name
    if announce then
        mp.osd_message("Profile: " .. name, 2)
    end
end

local function cycle()
    local idx = 1
    for i, p in ipairs(PROFILES) do
        if p == current then idx = i break end
    end
    local next_p = PROFILES[idx % #PROFILES + 1]
    apply(next_p, true)
    write_state(next_p)
end

-- Restore persisted choice once the file (and its profiles) are loaded.
-- Skipped for audio-only files (vo=null) — no renderer to tune.
mp.register_event("file-loaded", function()
    if current then return end -- already applied this session
    if mp.get_property("current-vo") == "null" then return end
    local saved = read_state()
    if saved and saved ~= PROFILES[1] then
        apply(saved, false)
        mp.msg.info("restored profile: " .. saved)
    else
        current = PROFILES[1]
    end
end)

mp.add_key_binding("ALT+p", "profile-cycle", cycle)