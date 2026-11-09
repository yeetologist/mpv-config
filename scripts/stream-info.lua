-- stream-info.lua
-- Displays rich yt-dlp / stream / video metadata with thumbnail in a compact HUD overlay
-- Supports opening the video URL directly in the default browser (keybind 'b')

local mp = require 'mp'
local utils = require 'mp.utils'
local assdraw = require 'mp.assdraw'
local options = require 'mp.options'

local opts = {
    duration = 4,                   -- duration in seconds before auto-hiding (for timed display-info mode)
    font_size = 19,                 -- base font size in virtual coordinates
    show_thumbnail = true,          -- display video thumbnail overlay
    thumb_width = 240,              -- thumbnail width in virtual coordinates (16:9 ratio)
    thumb_height = 135,             -- thumbnail height in virtual coordinates
    box_width = 780,                -- width of the HUD card
    show_description = true,        -- display video description excerpt
    max_description_lines = 2,      -- maximum lines of description
    show_engagement = true,         -- display view count and like count
    accent_color = "E5C07B",        -- BGR hex accent color (Gold/Yellow: E5C07B)
    label_color = "7BC0E5",         -- BGR hex label color (Cyan/Skyblue: 7BC0E5)
    text_color = "FFFFFF",          -- BGR hex primary text color
    subdued_color = "AAAAAA",       -- BGR hex secondary text color
    bg_opacity = "26",              -- Hex opacity for background box (26 ~= 85% opacity)
    python_path = "py",             -- Python executable (py, py.exe, or python)
    browser_key = "b",              -- Key to open YouTube URL in browser while HUD is active
    overlay_id = 55                 -- Unique overlay id for mpv overlay-add
}
options.read_options(opts, "stream_info")

local overlay = mp.create_osd_overlay("ass-events")
overlay.res_x = 1920
overlay.res_y = 1080

local is_visible = false
local is_toggle = false
local hide_timer = nil
local update_timer = nil
local ytdl_data = nil

local current_thumb_file = nil
local overlay_active = false
local scoped_binding_active = false

-- Resolve helper path
local helper_path = mp.command_native({"expand-path", "~~/script-opts/stream_info_helper.py"})

-- Cache directory for thumbnails
local temp_dir = os.getenv("TEMP") or os.getenv("TMP") or "C:\\Windows\\Temp"
local thumb_cache_dir = utils.join_path(temp_dir, "mpv_stream_thumbs")

-- Utility: simple string hash for cache filenames
local function simple_hash(str)
    if not str then return "unknown" end
    local h = 5381
    for i = 1, #str do
        h = ((h * 33) + string.byte(str, i)) % 2147483647
    end
    return string.format("%08x", h)
end

-- Utility: escape ASS special characters and clean newlines
local function sanitize_ass(text)
    if not text then return "" end
    text = tostring(text)
    text = text:gsub("[\r\n]", " ")
    -- Zero-Width No-Break Space prevents ASS backslash escapes from corrupting text
    text = text:gsub("\\", "\\\239\187\191")
    text = text:gsub("{", "\\{")
    text = text:gsub("}", "\\}")
    return text
end

-- Utility: format integer with commas (e.g. 1420500 -> "1,420,500")
local function format_comma_number(n)
    if not n or type(n) ~= "number" then return tostring(n or "N/A") end
    local formatted = tostring(math.floor(n))
    local k
    while true do
        formatted, k = string.gsub(formatted, "^(-?%d+)(%d%d%d)", '%1,%2')
        if k == 0 then break end
    end
    return formatted
end

-- Utility: compact number format (e.g. 1.4M, 85.2k)
local function format_compact_number(n)
    if not n or type(n) ~= "number" then return "" end
    if n >= 1000000000 then
        return string.format("%.2fB", n / 1000000000)
    elseif n >= 1000000 then
        return string.format("%.2fM", n / 1000000)
    elseif n >= 1000 then
        return string.format("%.1fk", n / 1000)
    else
        return tostring(n)
    end
end

-- Utility: format seconds to HH:MM:SS or MM:SS
local function format_time(seconds)
    if not seconds or seconds < 0 then return "00:00" end
    local h = math.floor(seconds / 3600)
    local m = math.floor((seconds % 3600) / 60)
    local s = math.floor(seconds % 60)
    if h > 0 then
        return string.format("%02d:%02d:%02d", h, m, s)
    else
        return string.format("%02d:%02d", m, s)
    end
end

-- Utility: format upload date (YYYYMMDD -> YYYY-MM-DD)
local function format_date(d)
    if not d then return nil end
    local str = tostring(d)
    local y, m, day = str:match("^(%d%d%d%d)(%d%d)(%d%d)$")
    if y and m and day then
        return string.format("%s-%s-%s", y, m, day)
    end
    return str
end

-- Truncate string with ellipsis preserving UTF-8 boundaries
local function truncate_string(str, max_len)
    if not str then return "" end
    if #str <= max_len then return str end
    if max_len <= 3 then return string.sub(str, 1, max_len) end

    local cut = max_len - 3
    while cut > 0 do
        local b = string.byte(str, cut)
        if b < 128 or b >= 192 then
            break
        end
        cut = cut - 1
    end
    if cut > 0 and string.byte(str, cut) >= 192 then
        cut = cut - 1
    end
    if cut <= 0 then cut = max_len - 3 end
    return string.sub(str, 1, cut) .. "..."
end

-- Resolve webpage URL from all possible sources
local function get_webpage_url()
    if ytdl_data then
        if ytdl_data.webpage_url and ytdl_data.webpage_url ~= "" then
            return ytdl_data.webpage_url
        end
        if ytdl_data.original_url and ytdl_data.original_url ~= "" then
            return ytdl_data.original_url
        end
        if ytdl_data.url and ytdl_data.url:match("^https?://") then
            return ytdl_data.url
        end
        if ytdl_data.id and #ytdl_data.id == 11 then
            return "https://www.youtube.com/watch?v=" .. ytdl_data.id
        end
    end

    local prop_url = mp.get_property("metadata/by-key/webpage_url")
    if prop_url and prop_url ~= "" then return prop_url end

    -- Check Comment tag (yt-dlp often saves the source URL into Comment)
    local comment = mp.get_property("metadata/by-key/comment") or mp.get_property("metadata/by-key/Comment")
    if comment and comment:match("^https?://") then
        return comment:match("https?://[%w-_%.%?%.:/%+=&]+")
    end

    local stream_open = mp.get_property("stream-open-filename")
    if stream_open and stream_open:match("^https?://") then
        return stream_open
    end

    local path = mp.get_property("path")
    if path and path:match("^https?://") then
        return path
    end

    return nil
end

-- Open active video URL in the default web browser
local function open_in_browser()
    local url = get_webpage_url()
    if not url then
        mp.osd_message("No YouTube / web URL found for this video", 3)
        return
    end

    mp.osd_message("Opening in browser: " .. url, 3)

    -- Launch using Python helper or Windows start command
    mp.command_native_async({
        name = "subprocess",
        args = { opts.python_path, helper_path, "open-url", url },
        detach = true
    }, function(success, res, err)
        if not success or not res or res.status ~= 0 then
            -- Fallback to direct Windows start command
            mp.command_native_async({
                name = "subprocess",
                args = { "cmd.exe", "/c", "start", "", url },
                detach = true
            }, function() end)
        end
    end)
end

-- Fetch yt-dlp metadata from mpv property
local function fetch_ytdl_data()
    local res = mp.get_property_native("user-data/mpv/ytdl/json-subprocess-result")
    if res and res.stdout and res.stdout ~= "" then
        local data, _ = utils.parse_json(res.stdout)
        if data and type(data) == "table" then
            ytdl_data = data
        end
    end
end

-- Resolve best thumbnail URL or path
local function get_thumbnail_src()
    if ytdl_data then
        if ytdl_data.thumbnail and ytdl_data.thumbnail ~= "" then
            return ytdl_data.thumbnail
        end
        if ytdl_data.thumbnails and #ytdl_data.thumbnails > 0 then
            -- Prefer medium to large thumbnails
            for _, t in ipairs(ytdl_data.thumbnails) do
                if t.url and (t.id == "maxresdefault" or (t.width and t.width >= 320)) then
                    return t.url
                end
            end
            return ytdl_data.thumbnails[#ytdl_data.thumbnails].url
        end
    end

    -- If local file, check if video path exists
    local path = mp.get_property("path")
    if path and not path:match("^https?://") then
        return path
    end

    return nil
end

-- Request thumbnail preparation via python helper in background
local function prepare_thumbnail()
    if not opts.show_thumbnail then return end

    local thumb_src = get_thumbnail_src()
    if not thumb_src or thumb_src == "" then return end

    local cache_id = (ytdl_data and ytdl_data.id) or simple_hash(thumb_src)
    local target_bgra = utils.join_path(thumb_cache_dir, string.format("thumb_%s_%dx%d.bgra", cache_id, opts.thumb_width, opts.thumb_height))

    -- Check if already cached
    local f = io.open(target_bgra, "rb")
    if f then
        local size = f:seek("end")
        f:close()
        if size == (opts.thumb_width * opts.thumb_height * 4) then
            current_thumb_file = target_bgra
            if is_visible then render_hud() end
            return
        end
    end

    -- Run asynchronous python helper to download and convert
    mp.command_native_async({
        name = "subprocess",
        args = {
            opts.python_path,
            helper_path,
            "fetch",
            thumb_src,
            target_bgra,
            tostring(opts.thumb_width),
            tostring(opts.thumb_height)
        },
        playback_only = false
    }, function(success, res, err)
        if success and res and res.status == 0 then
            current_thumb_file = target_bgra
            if is_visible then render_hud() end
        end
    end)
end

-- Clear thumbnail overlay
local function remove_thumbnail_overlay()
    if overlay_active then
        mp.command_native_async({"overlay-remove", opts.overlay_id}, function() end)
        overlay_active = false
    end
end

-- Enable / disable temporary scoped 'b' keybind
local function set_scoped_browser_key(enable)
    if enable and not scoped_binding_active and opts.browser_key and opts.browser_key ~= "" then
        mp.add_forced_key_binding(opts.browser_key, "stream-info-browser-scoped", open_in_browser)
        scoped_binding_active = true
    elseif not enable and scoped_binding_active and opts.browser_key and opts.browser_key ~= "" then
        mp.remove_key_binding("stream-info-browser-scoped")
        scoped_binding_active = false
    end
end

-- Render HUD Overlay
function render_hud()
    if not is_visible then return end

    if not ytdl_data then
        fetch_ytdl_data()
    end

    local title = (ytdl_data and ytdl_data.title) or mp.get_property("media-title") or mp.get_property("filename") or "Unknown"
    local channel = (ytdl_data and (ytdl_data.channel or ytdl_data.uploader or ytdl_data.creator))
        or mp.get_property("metadata/by-key/uploader")
        or mp.get_property("metadata/by-key/artist")
        or mp.get_property("metadata/by-key/channel")
        or mp.get_property("metadata/by-key/Author")
    local upload_date = format_date(ytdl_data and ytdl_data.upload_date)
        or mp.get_property("metadata/by-key/date")
        or mp.get_property("metadata/by-key/creation_time")
    local views = ytdl_data and ytdl_data.view_count
    local likes = ytdl_data and ytdl_data.like_count
    local webpage_url = get_webpage_url()

    local duration = mp.get_property_number("duration") or (ytdl_data and ytdl_data.duration) or 0
    local time_pos = mp.get_property_number("time-pos") or 0
    local percent_pos = mp.get_property_number("percent-pos") or 0

    local desc_text = (ytdl_data and ytdl_data.description)
        or mp.get_property("metadata/by-key/description")
        or mp.get_property("metadata/by-key/comment")

    -- Layout Dimensions
    local box_x = 60
    local box_y = 50
    local box_w = opts.box_width or 760
    local pad = 20
    local has_thumb = opts.show_thumbnail and (current_thumb_file ~= nil)

    local thumb_w = opts.thumb_width or 240
    local thumb_h = opts.thumb_height or 135
    local thumb_x = box_x + pad
    local thumb_y = box_y + pad + 24

    -- Right column text position
    local rx = has_thumb and (thumb_x + thumb_w + 16) or (box_x + pad)
    local rw = has_thumb and (box_w - pad * 2 - thumb_w - 16) or (box_w - pad * 2)

    local ass = assdraw.ass_new()

    -- Calculate dynamic card height
    local bottom_section_y = has_thumb and (thumb_y + thumb_h + 14) or (thumb_y + 110)
    local cur_y = bottom_section_y

    -- Divider line
    cur_y = cur_y + 14

    -- Source URL line
    if webpage_url and webpage_url ~= "" then
        cur_y = cur_y + 24
    end

    -- Description lines
    local desc_lines = {}
    if opts.show_description and desc_text and desc_text ~= "" then
        local count = 0
        for line in desc_text:gmatch("[^\r\n]+") do
            local trimmed = line:match("^%s*(.-)%s*$")
            if trimmed and trimmed ~= "" then
                count = count + 1
                table.insert(desc_lines, trimmed)
                if count >= opts.max_description_lines then break end
            end
        end
        cur_y = cur_y + (#desc_lines * 22) + 6
    end

    local box_h = (cur_y - box_y) + pad

    -- 1. Draw Semi-transparent Card Background
    ass:new_event()
    ass:pos(0, 0)
    ass:append(string.format("{\\bord1\\3c&H555555&\\3a&H40&\\1c&H121316&\\1a&H%s&}", opts.bg_opacity))
    ass:draw_start()
    ass:round_rect_cw(box_x, box_y, box_x + box_w, box_y + box_h, 12)
    ass:draw_stop()

    -- 2. Header Line
    local mode_hint = is_toggle and "[Alt+i to close]" or string.format("[%ds]", opts.duration)
    local browser_hint = webpage_url and string.format("  {\\1c&H%s&}[%s: Open in Browser]", opts.label_color, opts.browser_key) or ""
    ass:new_event()
    ass:pos(box_x + pad, box_y + pad)
    ass:an(7)
    ass:append(string.format("{\\b1\\fs18\\1c&H%s&}STREAM & VIDEO METADATA{\\b0\\fs14\\1c&H%s&}  %s%s",
        opts.accent_color, opts.subdued_color, mode_hint, browser_hint))

    -- 3. Thumbnail placeholder / border frame
    if has_thumb then
        ass:new_event()
        ass:pos(0, 0)
        ass:append(string.format("{\\bord1\\3c&H%s&\\3a&H70&\\1c&H000000&\\1a&H00&}", opts.accent_color))
        ass:draw_start()
        ass:round_rect_cw(thumb_x - 1, thumb_y - 1, thumb_x + thumb_w + 1, thumb_y + thumb_h + 1, 4)
        ass:draw_stop()

        -- Update mpv overlay-add for the thumbnail with proper window scaling
        local osd_w = mp.get_property_number("osd-width", 1920)
        local osd_h = mp.get_property_number("osd-height", 1080)
        local sx = osd_w / 1920
        local sy = osd_h / 1080

        local real_tx = math.floor(thumb_x * sx + 0.5)
        local real_ty = math.floor(thumb_y * sy + 0.5)
        local real_tw = math.floor(thumb_w * sx + 0.5)
        local real_th = math.floor(thumb_h * sy + 0.5)

        mp.command_native_async({
            "overlay-add",
            opts.overlay_id,
            real_tx,
            real_ty,
            current_thumb_file,
            0,
            "bgra",
            thumb_w,
            thumb_h,
            thumb_w * 4,
            real_tw,
            real_th
        }, function() end)
        overlay_active = true
    else
        remove_thumbnail_overlay()
    end

    -- 4. Right Column: Video Details
    local ry = thumb_y

    -- Title: wrap across 1 or 2 lines
    local line1, line2
    local wrap_limit = has_thumb and 40 or 75
    if #title > wrap_limit then
        local space_pos = title:sub(1, wrap_limit):match(".*()%s")
        if space_pos and space_pos > 15 then
            line1 = title:sub(1, space_pos - 1)
            line2 = truncate_string(title:sub(space_pos + 1), wrap_limit)
        else
            line1 = truncate_string(title:sub(1, wrap_limit), wrap_limit)
            line2 = truncate_string(title:sub(wrap_limit + 1), wrap_limit)
        end
    else
        line1 = title
        line2 = nil
    end

    ass:new_event()
    ass:pos(rx, ry)
    ass:an(7)
    ass:append(string.format("{\\b1\\fs20\\1c&H%s&}%s", opts.text_color, sanitize_ass(line1)))

    local line_offset = 0
    if line2 and line2 ~= "" then
        line_offset = 24
        ass:new_event()
        ass:pos(rx, ry + line_offset)
        ass:an(7)
        ass:append(string.format("{\\b1\\fs20\\1c&H%s&}%s", opts.text_color, sanitize_ass(line2)))
    end

    -- Channel & Date
    local channel_str = channel and sanitize_ass(channel) or "N/A"
    local date_str = upload_date and sanitize_ass(upload_date) or "N/A"
    ass:new_event()
    ass:pos(rx, ry + 28 + line_offset)
    ass:an(7)
    ass:append(string.format("{\\b1\\fs16\\1c&H%s&}Channel: {\\b0\\1c&H%s&}%s   {\\1c&H555555&}•   {\\b1\\1c&H%s&}Date: {\\b0\\1c&H%s&}%s",
        opts.label_color, opts.text_color, sanitize_ass(truncate_string(channel_str, 20)), opts.label_color, opts.text_color, date_str))

    -- Views & Likes
    local view_part = views and string.format("{\\b1\\1c&H%s&}Views: {\\b0\\1c&H%s&}%s (%s)",
        opts.label_color, opts.text_color, format_comma_number(views), format_compact_number(views)) or ""
    local like_part = likes and string.format("{\\b1\\1c&H%s&}Likes: {\\b0\\1c&H%s&}%s",
        opts.label_color, opts.text_color, format_comma_number(likes)) or ""
    ass:new_event()
    ass:pos(rx, ry + 54 + line_offset)
    ass:an(7)
    if view_part ~= "" and like_part ~= "" then
        ass:append(string.format("{\\fs16}%s   {\\1c&H555555&}•   %s", view_part, like_part))
    else
        ass:append(string.format("{\\fs16}%s", view_part ~= "" and view_part or like_part))
    end

    -- Progress & Duration
    local pos_str = format_time(time_pos)
    ass:new_event()
    ass:pos(rx, ry + 80 + line_offset)
    ass:an(7)
    if duration and duration > 0 then
        local dur_str = format_time(duration)
        ass:append(string.format("{\\b1\\fs16\\1c&H%s&}Progress: {\\b0\\1c&H%s&}%s / %s (%d%%)",
            opts.label_color, opts.text_color, pos_str, dur_str, math.floor(percent_pos + 0.5)))
    else
        ass:append(string.format("{\\b1\\fs16\\1c&H%s&}Progress: {\\b0\\1c&H%s&}%s (Live)",
            opts.label_color, opts.text_color, pos_str))
    end

    -- 5. Bottom Section: Divider, Source URL, Description
    local by = bottom_section_y

    -- Divider
    ass:new_event()
    ass:pos(box_x + pad, by)
    ass:an(7)
    ass:append("{\\b1\\fs10\\1c&H3A3A3C&}------------------------------------------------------------------------------------------------")
    by = by + 14

    -- Source URL
    if webpage_url and webpage_url ~= "" then
        ass:new_event()
        ass:pos(box_x + pad, by)
        ass:an(7)
        ass:append(string.format("{\\b1\\fs16\\1c&H%s&}Source: {\\b0\\1c&H%s&}%s",
            opts.label_color, opts.subdued_color, sanitize_ass(truncate_string(webpage_url, 76))))
        by = by + 24
    end

    -- Description excerpt
    for _, dline in ipairs(desc_lines) do
        ass:new_event()
        ass:pos(box_x + pad, by)
        ass:an(7)
        ass:append(string.format("{\\fs15\\1c&HCCCCCC&}%s", sanitize_ass(truncate_string(dline, 80))))
        by = by + 22
    end

    overlay.data = ass.text
    overlay:update()
end

-- Hide HUD Overlay and clean up
local function hide_hud()
    is_visible = false
    is_toggle = false
    if hide_timer then
        hide_timer:kill()
        hide_timer = nil
    end
    if update_timer then
        update_timer:kill()
        update_timer = nil
    end
    set_scoped_browser_key(false)
    remove_thumbnail_overlay()
    overlay:remove()
end

-- Display HUD in timed mode
local function display_info()
    is_visible = true
    is_toggle = false

    set_scoped_browser_key(true)
    if not current_thumb_file then
        prepare_thumbnail()
    end
    render_hud()

    if hide_timer then
        hide_timer:kill()
    end
    hide_timer = mp.add_timeout(opts.duration, hide_hud)

    if not update_timer then
        update_timer = mp.add_periodic_timer(0.5, render_hud)
    end
end

-- Toggle HUD persistently
local function toggle_info()
    if is_visible and is_toggle then
        hide_hud()
    else
        is_visible = true
        is_toggle = true

        if hide_timer then
            hide_timer:kill()
            hide_timer = nil
        end

        set_scoped_browser_key(true)
        if not current_thumb_file then
            prepare_thumbnail()
        end
        render_hud()

        if not update_timer then
            update_timer = mp.add_periodic_timer(0.5, render_hud)
        end
    end
end

-- Event Listeners
mp.observe_property("user-data/mpv/ytdl/json-subprocess-result", "native", function(_, val)
    if val and val.stdout and val.stdout ~= "" then
        local data, _ = utils.parse_json(val.stdout)
        if data and type(data) == "table" then
            ytdl_data = data
            prepare_thumbnail()
            if is_visible then render_hud() end
        end
    end
end)

mp.register_event("file-loaded", function()
    ytdl_data = nil
    current_thumb_file = nil
    fetch_ytdl_data()
    prepare_thumbnail()
    if is_visible then render_hud() end
end)

mp.register_event("end-file", function()
    ytdl_data = nil
    current_thumb_file = nil
    hide_hud()
end)

-- Re-adjust overlay-add coordinates when window is resized
mp.observe_property("osd-width", "number", function()
    if is_visible and overlay_active then
        render_hud()
    end
end)

-- Register Bindings & Messages
mp.add_key_binding(nil, "display-info", display_info)
mp.add_key_binding(nil, "display-info-toggle", toggle_info)
mp.add_key_binding(nil, "open-in-browser", open_in_browser)

mp.register_script_message("display-info", display_info)
mp.register_script_message("display-info-toggle", toggle_info)
mp.register_script_message("open-in-browser", open_in_browser)
