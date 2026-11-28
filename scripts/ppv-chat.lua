-- ppv-chat.lua
-- Toggleable read-only ppv.st live chat OSD overlay (right-side semi-transparent panel).
-- Connects lazily on toggle via helpers/ppv_chat.ts (Bun) and disconnects cleanly on hide/exit.

local mp = require 'mp'
local utils = require 'mp.utils'
local assdraw = require 'mp.assdraw'
local options = require 'mp.options'

local opts = {
    panel_width = 480,           -- virtual width in 1920x1080 coordinates (~25%)
    panel_margin_x = 16,         -- distance from right edge
    panel_margin_y = 56,         -- top and bottom margin
    padding_x = 16,              -- inner horizontal padding
    padding_y = 12,              -- inner vertical padding
    font = "Segoe UI",
    font_size = 20,
    header_font_size = 19,
    line_height = 26,
    msg_gap = 6,
    bg_color = "141210",         -- BGR hex (dark charcoal)
    bg_alpha = "48",             -- ASS alpha (00=opaque, FF=transparent; 48 ~= 72% opaque)
    header_bg_alpha = "28",      -- slightly darker header (~84% opaque)
    pinned_bg_color = "2A2418",  -- BGR hex subtle highlight for pinned bar
    pinned_bg_alpha = "34",
    text_color = "F2F2F2",       -- BGR hex
    muted_color = "A0A0A0",      -- BGR hex
    accent_color = "80DE4A",     -- BGR hex (ppv.st green)
    max_messages = 80,
    poll_interval = 0.2,
    bun_path = "bun",
}
options.read_options(opts, "ppv_chat")

local PPV_DOMAINS = {
    ["ppv.st"] = true,
    ["ppv.tj"] = true,
    ["ppvs.pk"] = true,
    ["ppv.rw"] = true,
    ["ppv.ms"] = true,
    ["ppv.bi"] = true,
    ["ppv.ug"] = true,
}

local EMBED_DOMAINS = {
    ["taifood-blog.asia"] = true,
}

local HELPER_SCRIPT = mp.command_native({"expand-path", "~~/helpers/ppv_chat.ts"})
local TEMP_DIR = os.getenv("TEMP") or os.getenv("TMP") or "C:\\Windows\\Temp"

local overlay = mp.create_osd_overlay("ass-events")
overlay.res_x = 1920
overlay.res_y = 1080

-- Current stream state
local current_uri = nil
local current_stream_id = nil
local current_stream_name = nil

-- Chat runtime state
local visible = false
local proc_handle = nil
local poll_timer = nil
local events_file = nil
local file_offset = 0
local partial_line = ""
local run_seq = 0

local status = "disconnected"
local status_detail = nil
local viewer_count = nil
local pinned_msg = nil
local messages = {}

local function extract_uri_from_url(url)
    if not url or url == "" then return nil end
    local host = url:match("^https?://([^/]+)")
    if not host then return nil end
    host = host:lower():gsub(":%d+$", ""):gsub("^www%.", "")
    local rest = url:match("^https?://[^/]+(/.*)$") or "/"
    rest = rest:gsub("[?#].*$", "")
    if PPV_DOMAINS[host] then
        local uri = rest:match("^/live/(.+)$")
        if uri then return uri:gsub("^/+", ""):gsub("/+$", "") end
    elseif EMBED_DOMAINS[host] then
        local uri = rest:match("^/embed/(.+)$")
        if uri then return uri:gsub("^/+", ""):gsub("/+$", "") end
    end
    return nil
end

local function sanitize_ass(text)
    if not text then return "" end
    text = tostring(text)
    text = text:gsub("[\r\n]", " ")
    text = text:gsub("\\", "\\\239\187\191")
    text = text:gsub("{", "\\{")
    text = text:gsub("}", "\\}")
    return text
end

-- Convert 6-char RGB hex to ASS BGR hex with minimum luminance for readability on dark panel
local function rgb_to_ass_bgr(hex)
    if not hex or #hex ~= 6 then return "E5C07B" end
    local r = tonumber(hex:sub(1, 2), 16)
    local g = tonumber(hex:sub(3, 4), 16)
    local b = tonumber(hex:sub(5, 6), 16)
    if not r or not g or not b then return "E5C07B" end
    local luma = 0.299 * r + 0.587 * g + 0.114 * b
    if luma < 95 then
        local lift = (95 - luma) * 1.15
        r = math.min(255, math.floor(r + lift))
        g = math.min(255, math.floor(g + lift))
        b = math.min(255, math.floor(b + lift))
    end
    return string.format("%02X%02X%02X", b, g, r)
end

local function format_badges(msg)
    local parts = {}
    local seen = {}
    local function add_badge(tag, bgr)
        if not seen[tag] then
            seen[tag] = true
            parts[#parts + 1] = string.format("{\\b1\\c&H%s&}[%s]{\\b0\\c&H%s&} ", bgr, tag, opts.text_color)
        end
    end

    if msg.admin then
        add_badge("ADMIN", "5555FF")
    end
    if type(msg.badges) == "table" then
        for _, b in ipairs(msg.badges) do
            local bl = tostring(b):lower()
            if bl == "admin" then
                add_badge("ADMIN", "5555FF")
            elseif bl == "mod" or bl == "moderator" then
                add_badge("MOD", "70E050")
            elseif bl == "vip" then
                add_badge("VIP", "E070D0")
            end
        end
    end
    return table.concat(parts), #parts
end

-- Approximate character wrap width for proportional font inside the panel
local function max_chars_per_line()
    local usable = opts.panel_width - (opts.padding_x * 2)
    return math.max(18, math.floor(usable / (opts.font_size * 0.52)))
end

local function wrap_plain(prefix_len, text, limit)
    local lines = {}
    local cur = ""
    local cur_limit = math.max(8, limit - prefix_len)

    local function push_line(s)
        lines[#lines + 1] = s
        cur_limit = limit
    end

    for word in text:gmatch("%S+") do
        if cur == "" then
            if #word <= cur_limit then
                cur = word
            else
                -- Hard-break very long tokens (URLs, spam)
                local idx = 1
                while idx <= #word do
                    local chunk = word:sub(idx, idx + cur_limit - 1)
                    idx = idx + cur_limit
                    if idx <= #word then
                        push_line(chunk)
                    else
                        cur = chunk
                    end
                end
            end
        elseif #cur + 1 + #word <= cur_limit then
            cur = cur .. " " .. word
        else
            push_line(cur)
            if #word <= cur_limit then
                cur = word
            else
                cur = ""
                local idx = 1
                while idx <= #word do
                    local chunk = word:sub(idx, idx + cur_limit - 1)
                    idx = idx + cur_limit
                    if idx <= #word then
                        push_line(chunk)
                    else
                        cur = chunk
                    end
                end
            end
        end
    end
    if cur ~= "" or #lines == 0 then
        lines[#lines + 1] = cur
    end
    return lines
end

local function draw_rect(x1, y1, x2, y2, color, alpha, radius)
    local ass = assdraw.ass_new()
    ass:new_event()
    ass:pos(0, 0)
    ass:append(string.format("{\\an7\\bord0\\shad0\\1c&H%s&\\1a&H%s&}", color, alpha))
    ass:draw_start()
    if radius and radius > 0 then
        ass:round_rect_cw(x1, y1, x2, y2, radius)
    else
        ass:rect_cw(x1, y1, x2, y2)
    end
    ass:draw_stop()
    return ass.text
end

local function render()
    if not visible then
        overlay:remove()
        return
    end

    local x2 = 1920 - opts.panel_margin_x
    local x1 = x2 - opts.panel_width
    local y1 = opts.panel_margin_y
    local y2 = 1080 - opts.panel_margin_y
    local header_h = 44
    local pad_x = opts.padding_x
    local pad_y = opts.padding_y
    local limit = max_chars_per_line()

    local events = {}

    -- Main panel backdrop
    events[#events + 1] = draw_rect(x1, y1, x2, y2, opts.bg_color, opts.bg_alpha, 10)
    -- Header bar backdrop
    events[#events + 1] = draw_rect(x1, y1, x2, y1 + header_h, opts.bg_color, opts.header_bg_alpha, 10)

    -- Status indicator color (BGR)
    local dot_color = "5555FF" -- red
    local status_label = "Disconnected"
    if status == "connected" then
        dot_color = opts.accent_color
        status_label = "Live"
    elseif status == "connecting" then
        dot_color = "55D4FF" -- yellow
        status_label = status_detail or "Connecting..."
    elseif status == "error" then
        dot_color = "5555FF"
        status_label = status_detail or "Error"
    end

    local title = "PPV Chat"
    if current_stream_name and current_stream_name ~= "" then
        local short = current_stream_name
        if #short > 22 then short = short:sub(1, 21) .. "…" end
        title = short
    end

    -- Header left: status dot + title
    events[#events + 1] = string.format(
        "{\\an4\\pos(%d,%d)\\fn%s\\fs%d\\bord1\\shad0\\1c&H%s&\\3c&H000000&}" ..
        "{\\c&H%s&}● {\\b1\\c&H%s&}%s{\\b0}",
        x1 + pad_x,
        y1 + math.floor(header_h / 2),
        opts.font,
        opts.header_font_size,
        opts.text_color,
        dot_color,
        opts.text_color,
        sanitize_ass(title)
    )

    -- Header right: viewer count or status
    local right_text = (status == "connected" and viewer_count ~= nil)
        and (tostring(viewer_count) .. " watching")
        or status_label
    events[#events + 1] = string.format(
        "{\\an6\\pos(%d,%d)\\fn%s\\fs%d\\bord1\\shad0\\1c&H%s&\\3c&H000000&}%s",
        x2 - pad_x,
        y1 + math.floor(header_h / 2),
        opts.font,
        opts.header_font_size - 2,
        opts.muted_color,
        sanitize_ass(right_text)
    )

    local feed_top = y1 + header_h + pad_y

    -- Optional pinned message banner
    if pinned_msg and pinned_msg.text and pinned_msg.text ~= "" then
        local pin_prefix = "[PIN] " .. (pinned_msg.username or "mod") .. ": "
        local pin_lines = wrap_plain(#pin_prefix, pinned_msg.text, limit)
        local max_pin_lines = math.min(#pin_lines, 2)
        local pin_h = max_pin_lines * opts.line_height + 14
        events[#events + 1] = draw_rect(
            x1 + 8,
            feed_top - 4,
            x2 - 8,
            feed_top - 4 + pin_h,
            opts.pinned_bg_color,
            opts.pinned_bg_alpha,
            6
        )
        local pin_color = rgb_to_ass_bgr(pinned_msg.color)
        for li = 1, max_pin_lines do
            local line_y = feed_top + 2 + (li - 1) * opts.line_height
            local content
            if li == 1 then
                content = string.format(
                    "{\\b1\\c&H55D4FF&}[PIN] {\\c&H%s&}%s:{\\b0\\c&H%s&} %s",
                    pin_color,
                    sanitize_ass(pinned_msg.username or "mod"),
                    opts.text_color,
                    sanitize_ass(pin_lines[1])
                )
            else
                content = sanitize_ass(pin_lines[li])
            end
            events[#events + 1] = string.format(
                "{\\an7\\pos(%d,%d)\\fn%s\\fs%d\\bord1\\shad0\\1c&H%s&\\3c&H000000&}%s",
                x1 + pad_x,
                line_y,
                opts.font,
                opts.font_size - 1,
                opts.text_color,
                content
            )
        end
        feed_top = feed_top + pin_h + 6
    end

    -- Chat feed rendered bottom-up so newest messages anchor at the bottom
    local cursor_y = y2 - pad_y
    if #messages == 0 then
        local empty_text = status == "connected" and "Waiting for messages..." or status_label
        events[#events + 1] = string.format(
            "{\\an5\\pos(%d,%d)\\fn%s\\fs%d\\bord1\\shad0\\1c&H%s&\\3c&H000000&}%s",
            math.floor((x1 + x2) / 2),
            math.floor((feed_top + y2) / 2),
            opts.font,
            opts.font_size,
            opts.muted_color,
            sanitize_ass(empty_text)
        )
    else
        for i = #messages, 1, -1 do
            local m = messages[i]
            local badge_ass, badge_count = format_badges(m)
            local uname = m.username or "anon"
            local prefix_chars = (badge_count * 6) + #uname + 2
            local wrapped = wrap_plain(prefix_chars, m.text or "", limit)
            local block_h = (#wrapped * opts.line_height) + opts.msg_gap

            if cursor_y - block_h < feed_top then
                break
            end

            local start_y = cursor_y - (#wrapped * opts.line_height)
            local ucolor = rgb_to_ass_bgr(m.color)

            for li = 1, #wrapped do
                local ly = start_y + (li - 1) * opts.line_height
                local line_text
                if li == 1 then
                    line_text = string.format(
                        "%s{\\b1\\c&H%s&}%s{\\b0\\c&H%s&}: %s",
                        badge_ass,
                        ucolor,
                        sanitize_ass(uname),
                        opts.text_color,
                        sanitize_ass(wrapped[1])
                    )
                else
                    line_text = sanitize_ass(wrapped[li])
                end

                events[#events + 1] = string.format(
                    "{\\an7\\pos(%d,%d)\\fn%s\\fs%d\\bord1\\shad0\\1c&H%s&\\3c&H000000&}%s",
                    x1 + pad_x,
                    ly,
                    opts.font,
                    opts.font_size,
                    opts.text_color,
                    line_text
                )
            end

            cursor_y = start_y - opts.msg_gap
        end
    end

    overlay.data = table.concat(events, "\n")
    overlay:update()
end

local function handle_event(ev)
    if type(ev) ~= "table" then return false end
    local t = ev.type
    if t == "status" then
        status = ev.status or "disconnected"
        status_detail = ev.detail
        return true
    elseif t == "viewers" then
        viewer_count = ev.count
        return true
    elseif t == "pinned" then
        pinned_msg = ev.message
        return true
    elseif t == "msg" and type(ev.message) == "table" then
        messages[#messages + 1] = ev.message
        if #messages > opts.max_messages then
            table.remove(messages, 1)
        end
        return true
    elseif t == "delete" and ev.target then
        local target_val = tostring(ev.target)
        local by_user = ev.by == "user_id"
        local filtered = {}
        for _, m in ipairs(messages) do
            local match = by_user and (tostring(m.system_user_id or "") == target_val)
                or (tostring(m.uuid or "") == target_val)
            if not match then
                filtered[#filtered + 1] = m
            end
        end
        messages = filtered
        return true
    end
    return false
end

local function poll_events()
    if not visible or not events_file then return end
    local f = io.open(events_file, "rb")
    if not f then return end
    f:seek("set", file_offset)
    local chunk = f:read("*a")
    file_offset = f:seek()
    f:close()

    if not chunk or chunk == "" then return end

    local data = partial_line .. chunk
    partial_line = ""

    local dirty = false
    local pos = 1
    while true do
        local nl = data:find("\n", pos, true)
        if not nl then
            partial_line = data:sub(pos)
            break
        end
        local line = data:sub(pos, nl - 1):gsub("\r$", "")
        pos = nl + 1
        if line ~= "" then
            local ev = utils.parse_json(line)
            if handle_event(ev) then
                dirty = true
            end
        end
    end

    if dirty then
        render()
    end
end

local function stop_helper()
    if poll_timer then
        poll_timer:kill()
        poll_timer = nil
    end
    if proc_handle then
        mp.abort_async_command(proc_handle)
        proc_handle = nil
    end
    if events_file then
        os.remove(events_file)
        events_file = nil
    end
    file_offset = 0
    partial_line = ""
end

local function start_helper()
    stop_helper()

    local target = (current_stream_id and current_stream_id ~= "") and current_stream_id or current_uri
    if not target or target == "" then return false end

    run_seq = run_seq + 1
    local my_seq = run_seq
    local pid = utils.getpid and utils.getpid() or 0
    events_file = utils.join_path(TEMP_DIR, string.format("mpv_ppv_chat_%d_%d.ndjson", pid, my_seq))

    status = "connecting"
    status_detail = nil
    viewer_count = nil
    pinned_msg = nil
    messages = {}
    file_offset = 0
    partial_line = ""

    proc_handle = mp.command_native_async({
        name = "subprocess",
        playback_only = false,
        capture_stdout = false,
        capture_stderr = false,
        args = { opts.bun_path, HELPER_SCRIPT, tostring(target), events_file },
    }, function(success, result)
        if my_seq ~= run_seq then return end
        proc_handle = nil
        if visible then
            poll_events()
            if status ~= "error" then
                status = "disconnected"
                status_detail = (not success or (result and result.status ~= 0))
                    and "Helper exited"
                    or nil
            end
            render()
        end
    end)

    poll_timer = mp.add_periodic_timer(opts.poll_interval, poll_events)
    render()
    return true
end

local function hide_chat()
    if not visible then return end
    visible = false
    stop_helper()
    overlay:remove()
end

local function toggle_chat()
    if visible then
        hide_chat()
        return
    end

    if not current_uri and not current_stream_id then
        local path = mp.get_property("path")
        current_uri = extract_uri_from_url(path)
    end

    if not current_uri and not current_stream_id then
        mp.osd_message("PPV Chat: Not playing a ppv.st stream", 2)
        return
    end

    visible = true
    start_helper()
end

-- Receive resolved metadata from ppv-resolver.lua
mp.register_script_message("set-stream", function(uri_name, stream_id, stream_name)
    if uri_name and uri_name ~= "" then
        current_uri = uri_name
    end
    if stream_id and stream_id ~= "" then
        current_stream_id = stream_id
    else
        current_stream_id = nil
    end
    if stream_name and stream_name ~= "" then
        current_stream_name = stream_name
    else
        current_stream_name = nil
    end
    if visible then
        start_helper()
    end
end)

-- Also detect ppv.st URLs directly before on_load rewrites stream-open-filename
mp.add_hook("on_load", 5, function()
    local path = mp.get_property("path")
    local uri = extract_uri_from_url(path)
    if uri then
        current_uri = uri
        current_stream_id = nil
        current_stream_name = nil
    else
        current_uri = nil
        current_stream_id = nil
        current_stream_name = nil
        if visible then hide_chat() end
    end
end)

mp.register_event("end-file", function()
    hide_chat()
    current_uri = nil
    current_stream_id = nil
    current_stream_name = nil
end)

mp.register_event("shutdown", function()
    stop_helper()
end)

mp.add_key_binding("C", "toggle", toggle_chat)
