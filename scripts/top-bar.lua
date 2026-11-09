-- top-bar.lua - Custom top progress bar with cache indicator for mpv
-- Renders an ASS overlay matching the styling of the bottom OSC seekbar.

local assdraw = require 'mp.assdraw'
local opt = require 'mp.options'
local msg = require 'mp.msg'

local user_opts = {
    enable = true,              -- Enable or disable the top progress bar

    -- Geometry
    bar_height = 2.0,           -- Height as % of window height (matches osd-bar-h=2)
    bar_width = 99.0,           -- Width as % of window width (matches osd-bar-w=99)
    top_margin = 0.5,           -- Distance from top edge in %

    -- Cache Indicator
    cache_style = "inverted",   -- "inverted" (cutout slit like OSC), "bar" (translucent fill), or "line"
    cache_alpha = 160,          -- Opacity for "bar" style (0=opaque, 255=invisible)
    show_cache_text = true,     -- Show "Cache: Xs" on the top right
    cache_text_color = "27EAEA",-- BGR yellow matching osc.lua and sub-color (#eaea27)

    -- Behavior & Timing
    duration = 2.0,             -- Seconds to stay visible after seek/pause (matches osd-duration=2000)
    persistent = false,         -- If true, the bar stays permanently visible
    show_on_pause = true,       -- Show bar briefly when playback is paused/unpaused

    -- Typography & Colors (ASS hex format: BGR)
    font = "JetBrainsMono Nerd Font Mono",
    font_size = 28,
    bg_color = "1A1A1A",
    border_color = "402632",    -- BGR for #DD322640
    pos_color = "FFFFFF",
    cache_color = "FFFFFF",
    text_color = "FFFFFF",
    show_status_text = true,    -- Show timecodes and percent below the bar
}

opt.read_options(user_opts, "top_bar")

local overlay = mp.create_osd_overlay("ass-events")
overlay.res_x = 1280
overlay.res_y = 720

local hide_timer = nil
local is_visible = false

local function format_time(seconds)
    if not seconds or seconds < 0 then return "00:00:00" end
    local h = math.floor(seconds / 3600)
    local m = math.floor((seconds % 3600) / 60)
    local s = math.floor(seconds % 60)
    return string.format("%02d:%02d:%02d", h, m, s)
end

local function render()
    if not user_opts.enable then
        overlay.data = ""
        overlay:update()
        return
    end

    local duration = mp.get_property_number("duration", nil)
    if not duration or duration <= 0 then
        overlay.data = ""
        overlay:update()
        return
    end

    local pos = mp.get_property_number("time-pos", 0) or 0
    local percent = mp.get_property_number("percent-pos", 0) or 0
    local paused = mp.get_property_bool("pause", false)
    local play_icon = paused and "⏸" or "▶"

    local cache_state = mp.get_property_native("demuxer-cache-state", nil)
    local seek_ranges = cache_state and cache_state["seekable-ranges"] or {}
    local cache_duration = cache_state and cache_state["cache-duration"] or 0

    local ass = assdraw.ass_new()

    local screen_w = 1280
    local screen_h = 720

    local bar_w = screen_w * (user_opts.bar_width / 100)
    local bar_h = screen_h * (user_opts.bar_height / 100)
    local x1 = (screen_w - bar_w) / 2
    local x2 = x1 + bar_w
    local y1 = screen_h * (user_opts.top_margin / 100)
    local y2 = y1 + bar_h

    local progress_x = x1 + math.min(1, math.max(0, pos / duration)) * bar_w

    -- 1. Outer background box & border
    ass:new_event()
    ass:pos(0, 0)
    ass:append(string.format("{\\blur0\\bord2\\3c&H%s&\\1c&H%s&\\1a&H40&}", user_opts.border_color, user_opts.bg_color))
    ass:draw_start()
    ass:rect_cw(x1, y1, x2, y2)
    ass:draw_stop()

    -- 2. Cache ranges
    if user_opts.cache_style == "bar" then
        for _, range in ipairs(seek_ranges) do
            local rx1 = math.max(x1, x1 + (range.start / duration) * bar_w)
            local rx2 = math.min(x2, x1 + (range["end"] / duration) * bar_w)
            if rx2 > rx1 then
                ass:new_event()
                ass:pos(0, 0)
                ass:append(string.format("{\\blur0\\bord0\\1c&H%s&\\1a&H%02X&}", user_opts.cache_color, user_opts.cache_alpha))
                ass:draw_start()
                ass:rect_cw(rx1, y1 + 1, rx2, y2 - 1)
                ass:draw_stop()
            end
        end
    elseif user_opts.cache_style == "line" then
        local line_h = math.max(2, math.floor(bar_h / 4))
        for _, range in ipairs(seek_ranges) do
            local rx1 = math.max(x1, x1 + (range.start / duration) * bar_w)
            local rx2 = math.min(x2, x1 + (range["end"] / duration) * bar_w)
            if rx2 > rx1 then
                ass:new_event()
                ass:pos(0, 0)
                ass:append(string.format("{\\blur0\\bord0\\1c&H%s&\\1a&H20&}", user_opts.cache_text_color))
                ass:draw_start()
                ass:rect_cw(rx1, y2 - 1 - line_h, rx2, y2 - 1)
                ass:draw_stop()
            end
        end
    end

    -- 3. Position progress fill (solid white)
    if progress_x > x1 then
        ass:new_event()
        ass:pos(0, 0)
        ass:append(string.format("{\\blur0\\bord0\\1c&H%s&\\1a&H00&}", user_opts.pos_color))
        ass:draw_start()
        ass:rect_cw(x1, y1 + 1, progress_x, y2 - 1)

        -- Inverted style inside position fill
        if user_opts.cache_style == "inverted" then
            local mid_y = (y1 + y2) / 2
            for _, range in ipairs(seek_ranges) do
                local rx1 = math.max(x1, x1 + (range.start / duration) * bar_w)
                local rx2 = math.min(progress_x, x1 + (range["end"] / duration) * bar_w)
                if rx2 > rx1 then
                    ass:rect_ccw(rx1, mid_y - 1, rx2, mid_y + 1)
                end
            end
        end
        ass:draw_stop()
    end

    -- Inverted style forward part (unfilled area)
    if user_opts.cache_style == "inverted" then
        local mid_y = (y1 + y2) / 2
        for _, range in ipairs(seek_ranges) do
            local rx1 = math.max(progress_x, x1 + (range.start / duration) * bar_w)
            local rx2 = math.min(x2, x1 + (range["end"] / duration) * bar_w)
            if rx2 > rx1 then
                ass:new_event()
                ass:pos(0, 0)
                ass:append(string.format("{\\blur0\\bord0\\1c&H%s&\\1a&H60&}", user_opts.pos_color))
                ass:draw_start()
                ass:rect_cw(rx1, mid_y - 1, rx2, mid_y + 1)
                ass:draw_stop()
            end
        end
    end

    -- 4. Chapter marks
    local chapters = mp.get_property_native("chapter-list", {})
    if chapters and #chapters > 0 then
        for _, ch in ipairs(chapters) do
            if ch.time and ch.time > 0 and ch.time < duration then
                local cx = x1 + (ch.time / duration) * bar_w
                ass:new_event()
                ass:pos(0, 0)
                ass:append("{\\blur0\\bord0\\1c&H000000&\\1a&H00&}")
                ass:draw_start()
                ass:rect_cw(cx - 1, y1 + 1, cx + 1, y2 - 1)
                ass:draw_stop()
            end
        end
    end

    -- 5. Text below the bar
    if user_opts.show_status_text then
        local text_y = y2 + 8
        local status_str = string.format("%s %s / %s (%.0f%%)", play_icon, format_time(pos), format_time(duration), percent)
        ass:new_event()
        ass:pos(x1, text_y)
        ass:an(7) -- top-left
        ass:append(string.format("{\\fn%s\\fs%d\\blur1\\bord2\\3c&H%s&\\1c&H%s&}%s",
            user_opts.font, user_opts.font_size, user_opts.border_color, user_opts.text_color, status_str))

        if user_opts.show_cache_text and cache_duration and cache_duration > 0 then
            local cache_str = string.format("Cache: %.0fs", cache_duration)
            ass:new_event()
            ass:pos(x2, text_y)
            ass:an(9) -- top-right
            ass:append(string.format("{\\fn%s\\fs%d\\blur1\\bord2\\3c&H%s&\\1c&H%s&}%s",
                user_opts.font, math.floor(user_opts.font_size * 0.9), user_opts.border_color, user_opts.cache_text_color, cache_str))
        end
    end

    overlay.data = ass.text
    overlay:update()
end

local function hide_bar()
    if user_opts.persistent then return end
    is_visible = false
    overlay.data = ""
    overlay:update()
end

local function show_bar()
    if not user_opts.enable then return end
    is_visible = true
    render()

    if not user_opts.persistent then
        if hide_timer then hide_timer:kill() end
        hide_timer = mp.add_timeout(user_opts.duration, hide_bar)
    end
end

-- Event observers
mp.register_event("seek", function()
    show_bar()
end)

mp.observe_property("playback-time", "number", function()
    if is_visible or user_opts.persistent then
        render()
    end
end)

mp.observe_property("demuxer-cache-state", "native", function()
    if is_visible or user_opts.persistent then
        render()
    end
end)

mp.observe_property("pause", "bool", function()
    if user_opts.show_on_pause then
        show_bar()
    end
end)

-- Script bindings / commands
local function toggle_topbar()
    user_opts.enable = not user_opts.enable
    if not user_opts.enable then
        hide_bar()
        mp.osd_message("Top bar: disabled")
    else
        show_bar()
        mp.osd_message("Top bar: enabled")
    end
end

mp.register_script_message("show-topbar", show_bar)
mp.register_script_message("toggle-topbar", toggle_topbar)
mp.register_script_message("topbar-enable", function() user_opts.enable = true show_bar() mp.osd_message("Top bar: enabled") end)
mp.register_script_message("topbar-disable", function() user_opts.enable = false hide_bar() mp.osd_message("Top bar: disabled") end)

mp.add_key_binding(nil, "show-topbar", show_bar)
mp.add_key_binding(nil, "toggle-topbar", toggle_topbar)

if user_opts.persistent then
    mp.register_event("file-loaded", function()
        render()
    end)
end
