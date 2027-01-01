local o = {

    device = "auto",
    linux_copy = "xclip -silent -selection clipboard -in",
    linux_paste = "xclip -selection clipboard -o",
    mac_copy = "pbcopy",
    mac_paste = "pbpaste",
    windows_copy = "powershell",
    windows_paste = "powershell",
    resume_offset = -0.65,
    osd_messages = true,
    time_seperator = " 🕒 ",
    prefer_filename_over_title = "local",
    copy_time_method = "all",
    specific_time_attributes = [[
	[ ["twitter", "?t=", ""], ["twitch", "?t=", "s"], ["youtube", "&t=", "s"] ]
	]],
    protocols_time_attribute = "&t=",
    local_time_attribute = "&time=",
    pastable_time_attributes = [[
	[" | time="]
	]],
    copy_keybind = [[
	["ctrl+c", "ctrl+C", "meta+c", "meta+C"]
	]],
    running_paste_behavior = "playlist",
    paste_keybind = [[
	["ctrl+v", "ctrl+V", "meta+v", "meta+V"]
	]],
    copy_specific_behavior = "path",
    copy_specific_keybind = [[
	["ctrl+alt+c", "ctrl+alt+C", "meta+alt+c", "meta+alt+C"]
	]],
    paste_specific_behavior = "playlist",
    paste_specific_keybind = [[
	["ctrl+alt+v", "ctrl+alt+V", "meta+alt+v", "meta+alt+V"]
	]],
    paste_protocols = [[
	["https?://", "magnet:", "rtmp:", "file:"]
	]],
    paste_extensions = [[
	["ac3", "a52", "eac3", "mlp", "dts", "dts-hd", "dtshd", "true-hd", "thd", "truehd", "thd+ac3", "tta", "pcm", "wav", "aiff", "aif",  "aifc", "amr", "awb", "au", "snd", "lpcm", "yuv", "y4m", "ape", "wv", "shn", "m2ts", "m2t", "mts", "mtv", "ts", "tsv", "tsa", "tts", "trp", "adts", "adt", "mpa", "m1a", "m2a", "mp1", "mp2", "mp3", "mpeg", "mpg", "mpe", "mpeg2", "m1v", "m2v", "mp2v", "mpv", "mpv2", "mod", "tod", "vob", "vro", "evob", "evo", "mpeg4", "m4v", "mp4", "mp4v", "mpg4", "m4a", "aac", "h264", "avc", "x264", "264", "hevc", "h265", "x265", "265", "flac", "oga", "ogg", "opus", "spx", "ogv", "ogm", "ogx", "mkv", "mk3d", "mka", "webm", "weba", "avi", "vfw", "divx", "3iv", "xvid", "nut", "flic", "fli", "flc", "nsv", "gxf", "mxf", "wma", "wm", "wmv", "asf", "dvr-ms", "dvr", "wtv", "dv", "hdv", "flv","f4v", "f4a", "qt", "mov", "hdmov", "rm", "rmvb", "ra", "ram", "3ga", "3ga2", "3gpp", "3gp", "3gp2", "3g2", "ay", "gbs", "gym", "hes", "kss", "nsf", "nsfe", "sap", "spc", "vgm", "vgz", "m3u", "m3u8", "pls", "cue",
	"ase", "art", "bmp", "blp", "cd5", "cit", "cpt", "cr2", "cut", "dds", "dib", "djvu", "egt", "exif", "gif", "gpl", "grf", "icns", "ico", "iff", "jng", "jpeg", "jpg", "jfif", "jp2", "jps", "lbm", "max", "miff", "mng", "msp", "nitf", "ota", "pbm", "pc1", "pc2", "pc3", "pcf", "pcx", "pdn", "pgm", "PI1", "PI2", "PI3", "pict", "pct", "pnm", "pns", "ppm", "psb", "psd", "pdd", "psp", "px", "pxm", "pxr", "qfx", "raw", "rle", "sct", "sgi", "rgb", "int", "bw", "tga", "tiff", "tif", "vtf", "xbm", "xcf", "xpm", "3dv", "amf", "ai", "awg", "cgm", "cdr", "cmx", "dxf", "e2d", "egt", "eps", "fs", "gbr", "odg", "svg", "stl", "vrml", "x3d", "sxd", "v2d", "vnd", "wmf", "emf", "art", "xar", "png", "webp", "jxr", "hdp", "wdp", "cur", "ecw", "iff", "lbm", "liff", "nrrd", "pam", "pcx", "pgf", "sgi", "rgb", "rgba", "bw", "int", "inta", "sid", "ras", "sun", "tga",
	"torrent"]
	]],
    paste_subtitles = [[
	["aqt", "gsub", "jss", "sub", "ttxt", "pjs", "psb", "rt", "smi", "slt", "ssf", "srt", "ssa", "ass", "usf", "idx", "vtt"]
	]],

    copy_time_format = [[
	["timestamp-concise"]
	]],
    osd_time_format = [[
	["default", "truncate"]
	]],
}

(require("mp.options")).read_options(o)
local utils = require("mp.utils")
local msg = require("mp.msg")

o.copy_keybind = utils.parse_json(o.copy_keybind)
o.paste_keybind = utils.parse_json(o.paste_keybind)
o.copy_specific_keybind = utils.parse_json(o.copy_specific_keybind)
o.paste_specific_keybind = utils.parse_json(o.paste_specific_keybind)
o.paste_protocols = utils.parse_json(o.paste_protocols)
o.paste_extensions = utils.parse_json(o.paste_extensions)
o.paste_subtitles = utils.parse_json(o.paste_subtitles)
o.specific_time_attributes = utils.parse_json(o.specific_time_attributes)
local pastable_time_attributes = utils.parse_json(o.pastable_time_attributes) or {}
o.copy_time_format = utils.parse_json(o.copy_time_format)
o.osd_time_format = utils.parse_json(o.osd_time_format)

local protocols = { "https?:", "magnet:", "rtmps?:", "smb:", "ftps?:", "sftp:" }
local seekTime = 0
local clip, clip_time, clip_file, clip_table, filePath, fileTitle
local clipboard_pasted = false

function has_value(tab, val)
    for _, value in ipairs(tab) do
        if value == val then
            return true
        end
    end

    return false
end

table.insert(pastable_time_attributes, o.protocols_time_attribute)
table.insert(pastable_time_attributes, o.local_time_attribute)
for i = 1, #o.specific_time_attributes do
    if not has_value(pastable_time_attributes, o.specific_time_attributes[i][2]) then
        table.insert(pastable_time_attributes, o.specific_time_attributes[i][2])
    end
end

if not o.device or o.device == "auto" then
    if os.getenv("windir") ~= nil then
        o.device = "windows"
    elseif
        os.execute('[ -d "/Applications" ]') == 0 and os.execute('[ -d "/Library" ]') == 0
        or os.execute('[ -d "/Applications" ]') == true and os.execute('[ -d "/Library" ]') == true
    then
        o.device = "mac"
    else
        o.device = "linux"
    end
end

function starts_protocol(tab, val)
    for _, value in ipairs(tab) do
        if val:find(value) == 1 then
            return true
        end
    end
    return false
end

function contain_value(tab, val)
    if not tab then
        return
    end
    if not val then
        return
    end

    for _, value in ipairs(tab) do
        if value.match(string.lower(val), string.lower(value)) then
            return true
        end
    end

    return false
end

function file_exists(name)
    local f = io.open(name, "r")
    if f ~= nil then
        io.close(f)
        return true
    else
        return false
    end
end

function format_time(seconds, sep, decimals, style)
    local function divmod(a, b)
        return math.floor(a / b), a % b
    end
    decimals = decimals == nil and 3 or decimals

    local h, remainder = divmod(seconds, 60 * 60)
    local m, s = divmod(remainder, 60)

    if decimals == "truncate" then
        s = math.floor(s)
        decimals = 0
        if style == "timestamp" then
            seconds = math.floor(seconds)
        end
    end

    if not style or style == "" or style == "default" then
        local second_format = string.format("%%0%d.%df", 2 + (decimals > 0 and decimals + 1 or 0), decimals)
        sep = sep and sep or ":"
        return string.format("%02d" .. sep .. "%02d" .. sep .. second_format, h, m, s)
    elseif style == "hms" or style == "hms-full" then
        sep = sep ~= nil and sep or " "
        if style == "hms-full" or h > 0 then
            return string.format("%dh" .. sep .. "%dm" .. sep .. "%." .. tostring(decimals) .. "fs", h, m, s)
        elseif m > 0 then
            return string.format("%dm" .. sep .. "%." .. tostring(decimals) .. "fs", m, s)
        else
            return string.format("%." .. tostring(decimals) .. "fs", s)
        end
    elseif style == "timestamp" then
        return string.format("%." .. tostring(decimals) .. "f", seconds)
    elseif style == "timestamp-concise" then
        return seconds
    end
end

function get_path()
    local path = mp.get_property("path")
    if not path then
        return
    end

    local title = mp.get_property("media-title"):gsub('"', "")

    local source = starts_protocol(protocols, path) and "protocols" or "local"
    if o.prefer_filename_over_title == source or o.prefer_filename_over_title == "all" then
        title = mp.get_property("filename"):gsub('"', "")
    end

    return path, title
end

function handleres(res, args)
    if not res.error and res.status == 0 then
        return res.stdout
    else
        msg.error("There was an error getting " .. o.device .. " clipboard: ")
        msg.error("  Status: " .. (res.status or ""))
        msg.error("  Error: " .. (res.error or ""))
        msg.error("  stdout: " .. (res.stdout or ""))
        msg.error("args: " .. utils.to_string(args))
        return ""
    end
end

local function capture_output(cmd)
    local f = assert(io.popen(cmd, "r"))
    local s = assert(f:read("*a"))
    f:close()
    return s
end

function make_raw(s)
    if not s then
        return ""
    end
    s = string.gsub(s, "^%s+", "")
    s = string.gsub(s, "%s+$", "")
    s = string.gsub(s, "[\n\r]+", " ")
    return s
end

function get_extension(path)
    if not path then
        return "nomatch"
    end

    local match = string.match(path, "%.([^%.]+)$")
    if match == nil then
        return "nomatch"
    else
        return match
    end
end

function get_specific_attribute(target_path)
    local pre_attribute = ""
    local after_attribute = ""
    if not starts_protocol(protocols, target_path) then
        pre_attribute = o.local_time_attribute
    elseif starts_protocol(protocols, target_path) then
        pre_attribute = o.protocols_time_attribute
        for i = 1, #o.specific_time_attributes do
            if contain_value({ o.specific_time_attributes[i][1] }, target_path) then
                pre_attribute = o.specific_time_attributes[i][2]
                after_attribute = o.specific_time_attributes[i][3]
                break
            end
        end
    end
    return pre_attribute, after_attribute
end

function get_time_attribute(target_path)
    local pre_attribute = ""
    for i = 1, #pastable_time_attributes do
        if contain_value({ pastable_time_attributes[i] }, target_path) then
            pre_attribute = pastable_time_attributes[i]
            break
        end
    end
    return pre_attribute
end

function get_clipboard()
    local clipboard
    if o.device == "linux" then
        clipboard = capture_output(o.linux_paste)
        return clipboard
    elseif o.device == "windows" then
        if o.windows_paste == "powershell" then
            local args = {
                "powershell",
                "-NoProfile",
                "-Command",
                [[& {
					Trap {
						Write-Error -ErrorRecord $_
						Exit 1
					}
					$clip = Get-Clipboard -Raw -Format Text -TextFormatType UnicodeText
					if (-not $clip) {
						$clip = Get-Clipboard -Raw -Format FileDropList
					}
					$u8clip = [System.Text.Encoding]::UTF8.GetBytes($clip)
					[Console]::OpenStandardOutput().Write($u8clip, 0, $u8clip.Length)
				}]],
            }
            return handleres(utils.subprocess({ args = args, cancellable = false }), args)
        else
            clipboard = capture_output(o.windows_paste)
            return clipboard
        end
    elseif o.device == "mac" then
        clipboard = capture_output(o.mac_paste)
        return clipboard
    end
    return ""
end

function set_clipboard(text)
    local pipe
    if o.device == "linux" then
        pipe = io.popen(o.linux_copy, "w")
        if not pipe then
            msg.error("Could not open clipboard pipe")
            return
        end
        pipe:write(text)
        pipe:close()
    elseif o.device == "windows" then
        if o.windows_copy == "powershell" then
            utils.subprocess({
                args = {
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    string.format(
                        [[& {
					Trap {
						Write-Error -ErrorRecord $_
						Exit 1
					}
					Add-Type -AssemblyName PresentationCore
					[System.Windows.Clipboard]::SetText('%s')
				}]],
                        text
                    ),
                },
            })
        else
            pipe = io.popen(o.windows_copy, "w")
            if not pipe then
                msg.error("Could not open clipboard pipe")
                return
            end
            pipe:write(text)
            pipe:close()
        end
    elseif o.device == "mac" then
        pipe = io.popen(o.mac_copy, "w")
        if not pipe then
            msg.error("Could not open clipboard pipe")
            return
        end
        pipe:write(text)
        pipe:close()
    end
    return ""
end

local function html_decode_basic(s)
    return (
        s:gsub("&amp;", "&")
            :gsub("&#38;", "&")
            :gsub("&#x26;", "&")
            :gsub("&quot;", '"')
            :gsub("&#34;", '"')
            :gsub("&apos;", "'")
            :gsub("&#39;", "'")
            :gsub("&lt;", "<")
            :gsub("&gt;", ">")
    )
end

local function trim_trailing_url_punct(u)
    u = u:gsub("%[/[uU][rR][lL]%].*$", ""):gsub("%[/[lL][iI][nN][kK]%].*$", "")
    u = u:gsub("',%s.*$", "")

    local sq_depth = 0
    for i = 1, #u do
        local ch = u:sub(i, i)
        if ch == "[" then
            sq_depth = sq_depth + 1
        elseif ch == "]" then
            if sq_depth == 0 then
                u = u:sub(1, i - 1)
                break
            end
            sq_depth = sq_depth - 1
        end
    end

    while #u > 0 do
        local last = u:sub(-1)
        if
            last == ","
            or last == ";"
            or last == "."
            or last == "!"
            or last == "?"
            or last == ":"
            or last == '"'
            or last == "'"
            or last == "<"
            or last == ">"
            or last == "`"
        then
            u = u:sub(1, -2)
        elseif last == ")" then
            local _, opens = u:gsub("%(", "")
            local _, closes = u:gsub("%)", "")
            if closes > opens then
                u = u:sub(1, -2)
            else
                break
            end
        elseif last == "]" then
            local _, opens = u:gsub("%[", "")
            local _, closes = u:gsub("%]", "")
            if closes > opens then
                u = u:sub(1, -2)
            else
                break
            end
        elseif last == "}" then
            local _, opens = u:gsub("{", "")
            local _, closes = u:gsub("}", "")
            if closes > opens then
                u = u:sub(1, -2)
            else
                break
            end
        else
            break
        end
    end
    return u
end

local function extract_urls_jd(text)
    if not text or text == "" then
        return {}
    end
    local s = html_decode_basic(text)
    s = s:gsub("[hH][xX%*][xX%*][pP]([sS]?)://", "http%1://")

    local starts = {}
    local search_pos = 1
    while search_pos <= #s do
        local best_s, best_e
        for _, pat in ipairs({
            "[hH][tT][tT][pP][sS]?://",
            "[rR][tT][mM][pP][sS]?://",
            "[fF][tT][pP][sS]?://",
            "[mM][aA][gG][nN][eE][tT]:%?",
        }) do
            local ms, me = s:find(pat, search_pos)
            if ms and (not best_s or ms < best_s) then
                best_s, best_e = ms, me
            end
        end
        if not best_s then
            break
        end
        table.insert(starts, best_s)
        search_pos = best_e + 1
    end

    if #starts == 0 then
        return {}
    end

    local urls = {}
    local seen = {}
    for i = 1, #starts do
        local seg_start = starts[i]
        local seg_end = (i < #starts) and (starts[i + 1] - 1) or #s
        local slice = s:sub(seg_start, seg_end)
        local raw = slice:match("^[^%s\"'<>]+") or ""
        local cleaned = trim_trailing_url_punct(raw)
        if #cleaned >= 10 and not seen[cleaned] then
            seen[cleaned] = true
            table.insert(urls, cleaned)
        end
    end
    return urls
end

function parse_clipboard(text)
    if not text then
        return nil, nil, nil, {}
    end

    local parsed_clip, parsed_clip_file, parsed_clip_time, pre_attribute
    local parsed_clip_table = {}
    parsed_clip = text

    local extracted_urls = extract_urls_jd(text)
    if #extracted_urls > 0 then
        local single_time = nil
        if #extracted_urls == 1 then
            local raw_single = make_raw(text)
            local attr = get_time_attribute(raw_single)
            if attr and attr ~= "" then
                local t = string.match(raw_single, attr .. "(%d*%.?%d*)")
                if t then
                    single_time = tonumber(t)
                end
            end
        end

        for _, u in ipairs(extracted_urls) do
            table.insert(parsed_clip_table, { u, single_time, get_extension(u) })
        end

        parsed_clip_file = extracted_urls[1]
        parsed_clip_time = single_time
        parsed_clip = parsed_clip_file
        return parsed_clip, parsed_clip_file, parsed_clip_time, parsed_clip_table
    end

    for c in parsed_clip:gmatch("[^\n\r]+") do
        local c_pre_attribute, c_clip_file, c_clip_time, c_clip_extension
        c = make_raw(c)
        c_pre_attribute = get_time_attribute(c)
        if string.match(c, "(.*)" .. c_pre_attribute) then
            c_clip_file = string.match(c, "(.*)" .. c_pre_attribute)
            c_clip_time = tonumber(string.match(c, c_pre_attribute .. "(%d*%.?%d*)"))
        elseif string.match(c, '^"(.*)"$') then
            c_clip_file = string.match(c, '^"(.*)"$')
        else
            c_clip_file = c
        end

        c_clip_extension = get_extension(c_clip_file)
        table.insert(parsed_clip_table, { c_clip_file, c_clip_time, c_clip_extension })
    end

    parsed_clip = make_raw(parsed_clip)
    pre_attribute = get_time_attribute(parsed_clip)

    if string.match(parsed_clip, "(.*)" .. pre_attribute) then
        parsed_clip_file = string.match(parsed_clip, "(.*)" .. pre_attribute)
        parsed_clip_time = tonumber(string.match(parsed_clip, pre_attribute .. "(%d*%.?%d*)"))
    elseif string.match(parsed_clip, '^"(.*)"$') then
        parsed_clip_file = string.match(parsed_clip, '^"(.*)"$')
    else
        parsed_clip_file = parsed_clip
    end

    return parsed_clip, parsed_clip_file, parsed_clip_time, parsed_clip_table
end

function copy()
    if filePath ~= nil then
        if
            o.copy_time_method == "none"
            or o.copy_time_method == ""
            or (o.copy_time_method == "protocols" and not starts_protocol(protocols, filePath))
            or (o.copy_time_method == "local" and starts_protocol(protocols, filePath))
        then
            copy_specific("path")
            return
        elseif o.copy_time_method == "specifics" then
            if not starts_protocol(protocols, filePath) then
                copy_specific("path")
                return
            else
                for i = 1, #o.specific_time_attributes do
                    if contain_value({ o.specific_time_attributes[i][1] }, filePath) then
                        copy_specific("path&timestamp")
                        return
                    end
                end
                copy_specific("path")
                return
            end
        else
            copy_specific("path&timestamp")
            return
        end
    else
        if o.osd_messages == true then
            mp.osd_message("Failed to Copy\nNo Video Found")
        end
        msg.info("Failed to copy, no video found")
    end
end

function copy_specific(action)
    if not action then
        return
    end

    if filePath == nil then
        if o.osd_messages == true then
            mp.osd_message("Failed to Copy\nNo Video Found")
        end
        msg.info("Failed to copy, no video found")
        return
    else
        if action == "title" then
            if o.osd_messages == true then
                mp.osd_message("Copied:\n" .. fileTitle)
            end
            set_clipboard(fileTitle)
            msg.info("Copied the below into clipboard:\n" .. fileTitle)
        end
        if action == "path" then
            if o.osd_messages == true then
                mp.osd_message("Copied:\n" .. filePath)
            end
            set_clipboard(filePath)
            msg.info("Copied the below into clipboard:\n" .. filePath)
        end
        if action == "timestamp" then
            local pre_attribute, after_attribute = get_specific_attribute(filePath)
            local video_time = mp.get_property_number("time-pos")
            if o.osd_messages == true then
                mp.osd_message(
                    "Copied"
                        .. o.time_seperator
                        .. format_time(video_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
                )
            end
            set_clipboard(
                pre_attribute
                    .. format_time(video_time, o.copy_time_format[3], o.copy_time_format[2], o.copy_time_format[1])
                    .. after_attribute
            )
            msg.info(
                "Copied the below into clipboard:\n"
                    .. pre_attribute
                    .. format_time(video_time, o.copy_time_format[3], o.copy_time_format[2], o.copy_time_format[1])
                    .. after_attribute
            )
        end
        if action == "path&timestamp" then
            local pre_attribute, after_attribute = get_specific_attribute(filePath)
            local video_time = mp.get_property_number("time-pos")
            if o.osd_messages == true then
                mp.osd_message(
                    "Copied:\n"
                        .. fileTitle
                        .. o.time_seperator
                        .. format_time(video_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
                )
            end
            set_clipboard(
                filePath
                    .. pre_attribute
                    .. format_time(video_time, o.copy_time_format[3], o.copy_time_format[2], o.copy_time_format[1])
                    .. after_attribute
            )
            msg.info(
                "Copied the below into clipboard:\n"
                    .. filePath
                    .. pre_attribute
                    .. format_time(video_time, o.copy_time_format[3], o.copy_time_format[2], o.copy_time_format[1])
                    .. after_attribute
            )
        end
    end
end

function trigger_paste_action(action)
    if not action then
        return
    end

    if action == "load-file" then
        filePath = clip_file
        if o.osd_messages == true then
            if clip_time ~= nil then
                mp.osd_message(
                    "Pasted:\n"
                        .. clip_file
                        .. o.time_seperator
                        .. format_time(clip_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
                )
            else
                mp.osd_message("Pasted:\n" .. clip_file)
            end
        end
        mp.commandv("loadfile", clip_file)
        clipboard_pasted = true

        if clip_time ~= nil then
            msg.info("Pasted the below file into mpv:\n" .. clip_file .. format_time(clip_time))
        else
            msg.info("Pasted the below file into mpv:\n" .. clip_file)
        end
    end

    if action == "load-subtitle" then
        if o.osd_messages == true then
            mp.osd_message("Pasted Subtitle:\n" .. clip_file)
        end
        mp.commandv("sub-add", clip_file, "select")
        msg.info("Pasted the below subtitle into mpv:\n" .. clip_file)
    end

    if action == "file-seek" then
        local video_duration = mp.get_property_number("duration")
        seekTime = clip_time + o.resume_offset

        if seekTime > video_duration then
            if o.osd_messages == true then
                mp.osd_message(
                    "Time Paste Exceeds Video Length"
                        .. o.time_seperator
                        .. format_time(clip_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
                )
            end
            msg.info("The time pasted exceeds the video length:\n" .. format_time(clip_time))
            return
        end

        if seekTime < 0 then
            seekTime = 0
        end

        if o.osd_messages == true then
            mp.osd_message(
                "Resumed to Pasted Time"
                    .. o.time_seperator
                    .. format_time(clip_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
            )
        end
        mp.commandv("seek", seekTime, "absolute", "exact")
        msg.info("Resumed to the pasted time" .. o.time_seperator .. format_time(clip_time))
    end

    if action == "add-playlist" then
        if o.osd_messages == true then
            mp.osd_message("Pasted Into Playlist:\n" .. clip_file)
        end
        mp.commandv("loadfile", clip_file, "append-play")
        msg.info("Pasted the below into playlist:\n" .. clip_file)
    end

    if action == "error-subtitle" then
        if o.osd_messages == true then
            mp.osd_message("Subtitle Paste Requires Running Video:\n" .. clip_file)
        end
        msg.info("Subtitles can only be pasted if a video is running:\n" .. clip_file)
    end

    if action == "error-unsupported" then
        if o.osd_messages == true then
            mp.osd_message("Paste of this item is unsupported possibly due to configuration:\n" .. clip)
        end
        msg.info(
            "Failed to paste into mpv, pasted item shown below is unsupported possibly due to configuration:\n" .. clip
        )
    end

    if action == "error-missing" then
        if o.osd_messages == true then
            mp.osd_message("File Doesn't Exist:\n" .. clip_file)
        end
        msg.info("The file below doesn't seem to exist:\n" .. clip_file)
    end

    if action == "error-time" then
        if o.osd_messages == true then
            if clip_time ~= nil then
                mp.osd_message(
                    "Time Paste Requires Running Video"
                        .. o.time_seperator
                        .. format_time(clip_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
                )
            else
                mp.osd_message("Time Paste Requires Running Video")
            end
        end

        if clip_time ~= nil then
            msg.info("Time can only be pasted if a video is running:\n" .. format_time(clip_time))
        else
            msg.info("Time can only be pasted if a video is running")
        end
    end

    if action == "error-missingtime" then
        if o.osd_messages == true then
            mp.osd_message("Clipboard does not contain time for seeking:\n" .. clip)
        end
        msg.info("Clipboard does not contain the time attribute and time for seeking:\n" .. clip)
    end

    if action == "error-samefile" then
        if o.osd_messages == true then
            mp.osd_message("Pasted file is already running:\n" .. clip)
        end
        msg.info("Pasted file shown below is already running:\n" .. clip)
    end

    if action == "error-unknown" then
        if o.osd_messages == true then
            mp.osd_message("Paste was ignored due to an error:\n" .. clip)
        end
        msg.info("Paste was ignored due to an error:\n" .. clip)
    end
end

function multipaste()
    if #clip_table < 2 then
        return msg.warn("Single paste should be called instead of multipaste")
    end
    local file_ignored_total = 0
    local file_subtitle_total = 0
    local triggered_multipaste = {}

    if filePath == nil then
        for i = 1, #clip_table do
            if
                file_exists(clip_table[i][1]) and has_value(o.paste_extensions, clip_table[i][3])
                or starts_protocol(o.paste_protocols, clip_table[i][1])
            then
                filePath = clip_table[i][1]
                mp.commandv("loadfile", clip_table[i][1])
                clipboard_pasted = true
                table.remove(clip_table, i)
                triggered_multipaste[1] = true
                break
            end
        end
    end

    if filePath ~= nil then
        for i = 1, #clip_table do
            if
                file_exists(clip_table[i][1]) and has_value(o.paste_extensions, clip_table[i][3])
                or starts_protocol(o.paste_protocols, clip_table[i][1])
            then
                mp.commandv("loadfile", clip_table[i][1], "append-play")
                triggered_multipaste[2] = true
            elseif file_exists(clip_table[i][1]) and has_value(o.paste_subtitles, clip_table[i][3]) then
                mp.commandv("sub-add", clip_table[i][1])
                file_subtitle_total = file_subtitle_total + 1
            elseif
                not has_value(o.paste_extensions, clip_table[i][3])
                and not has_value(o.paste_subtitles, clip_table[i][3])
            then
                msg.warn(
                    "The below was ignored since it is unsupported possibly due to configuration:\n" .. clip_table[i][1]
                )
                file_ignored_total = file_ignored_total + 1
            elseif not file_exists(clip_table[i][1]) then
                msg.warn("The below doesn't seem to exist:\n" .. clip_table[i][1])
                file_ignored_total = file_ignored_total + 1
            else
                msg.warn("The below was ignored due to an error:\n" .. clip_table[i][1])
                file_ignored_total = file_ignored_total + 1
            end
        end
    end

    local osd_msg = ""
    if triggered_multipaste[1] == true then
        if osd_msg ~= "" then
            osd_msg = osd_msg .. "\n"
        end
        osd_msg = osd_msg .. "Pasted: " .. filePath
    end
    if file_subtitle_total > 0 then
        if osd_msg ~= "" then
            osd_msg = osd_msg .. "\n"
        end
        osd_msg = osd_msg .. "Added " .. file_subtitle_total .. " Subtitle/s"
    end
    if triggered_multipaste[2] == true then
        if osd_msg ~= "" then
            osd_msg = osd_msg .. "\n"
        end
        osd_msg = osd_msg
            .. "Added Into Playlist "
            .. #clip_table - file_ignored_total - file_subtitle_total
            .. " item/s"
    end
    if file_ignored_total > 0 then
        if osd_msg ~= "" then
            osd_msg = osd_msg .. "\n"
        end
        osd_msg = osd_msg .. "Ignored " .. file_ignored_total .. " Item/s"
    end

    if osd_msg == "" then
        osd_msg = "Pasted Items Ignored or Unable To Append Into Video:\n" .. clip
    end

    if o.osd_messages == true then
        mp.osd_message(osd_msg)
    end
    msg.info(osd_msg)
end

function paste()
    if o.osd_messages == true then
        mp.osd_message("Pasting...")
    end
    msg.info("Pasting...")

    clip = get_clipboard()
    if not clip then
        msg.error("Clipboard is empty")
        return
    end
    clip, clip_file, clip_time, clip_table = parse_clipboard(clip)

    if #clip_table > 1 then
        multipaste()
    else
        local currentVideoExtension = string.lower(get_extension(clip_file))
        if filePath == nil then
            if
                file_exists(clip_file) and has_value(o.paste_extensions, currentVideoExtension)
                or starts_protocol(o.paste_protocols, clip_file)
            then
                trigger_paste_action("load-file")
            elseif file_exists(clip_file) and has_value(o.paste_subtitles, currentVideoExtension) then
                trigger_paste_action("error-subtitle")
            elseif
                not has_value(o.paste_extensions, currentVideoExtension)
                and not has_value(o.paste_subtitles, currentVideoExtension)
            then
                trigger_paste_action("error-unsupported")
            elseif not file_exists(clip_file) then
                trigger_paste_action("error-missing")
            else
                trigger_paste_action("error-unknown")
            end
        else
            if file_exists(clip_file) and has_value(o.paste_subtitles, currentVideoExtension) then
                trigger_paste_action("load-subtitle")
            elseif o.running_paste_behavior == "playlist" then
                if
                    filePath ~= clip_file
                        and file_exists(clip_file)
                        and has_value(o.paste_extensions, currentVideoExtension)
                    or filePath ~= clip_file and starts_protocol(o.paste_protocols, clip_file)
                    or filePath == clip_file and file_exists(clip_file) and has_value(
                        o.paste_extensions,
                        currentVideoExtension
                    ) and clip_time == nil
                    or filePath == clip_file and starts_protocol(o.paste_protocols, clip_file) and clip_time == nil
                then
                    trigger_paste_action("add-playlist")
                elseif clip_time ~= nil then
                    trigger_paste_action("file-seek")
                elseif
                    not has_value(o.paste_extensions, currentVideoExtension)
                    and not has_value(o.paste_subtitles, currentVideoExtension)
                then
                    trigger_paste_action("error-unsupported")
                elseif not file_exists(clip_file) then
                    trigger_paste_action("error-missing")
                else
                    trigger_paste_action("error-unknown")
                end
            elseif o.running_paste_behavior == "timestamp" then
                if clip_time ~= nil then
                    trigger_paste_action("file-seek")
                elseif
                    file_exists(clip_file) and has_value(o.paste_extensions, currentVideoExtension)
                    or starts_protocol(o.paste_protocols, clip_file)
                then
                    trigger_paste_action("add-playlist")
                elseif
                    not has_value(o.paste_extensions, currentVideoExtension)
                    and not has_value(o.paste_subtitles, currentVideoExtension)
                then
                    trigger_paste_action("error-unsupported")
                elseif not file_exists(clip_file) then
                    trigger_paste_action("error-missing")
                else
                    trigger_paste_action("error-unknown")
                end
            elseif o.running_paste_behavior == "force" then
                if
                    filePath ~= clip_file
                        and file_exists(clip_file)
                        and has_value(o.paste_extensions, currentVideoExtension)
                    or filePath ~= clip_file and starts_protocol(o.paste_protocols, clip_file)
                then
                    trigger_paste_action("load-file")
                elseif clip_time ~= nil then
                    trigger_paste_action("file-seek")
                elseif
                    file_exists(clip_file) and filePath == clip_file
                    or filePath == clip_file and starts_protocol(o.paste_protocols, clip_file)
                then
                    trigger_paste_action("add-playlist")
                elseif
                    not has_value(o.paste_extensions, currentVideoExtension)
                    and not has_value(o.paste_subtitles, currentVideoExtension)
                then
                    trigger_paste_action("error-unsupported")
                elseif not file_exists(clip_file) then
                    trigger_paste_action("error-missing")
                else
                    trigger_paste_action("error-unknown")
                end
            end
        end
    end
end

function paste_specific(action)
    if not action then
        return
    end

    if o.osd_messages == true then
        mp.osd_message("Pasting...")
    end
    msg.info("Pasting...")

    clip = get_clipboard()
    if not clip then
        msg.error("Clipboard is empty")
        return
    end
    clip, clip_file, clip_time, clip_table = parse_clipboard(clip)

    if #clip_table > 1 then
        multipaste()
    else
        local currentVideoExtension = string.lower(get_extension(clip_file))
        if action == "playlist" then
            if
                file_exists(clip_file) and has_value(o.paste_extensions, currentVideoExtension)
                or starts_protocol(o.paste_protocols, clip_file)
            then
                trigger_paste_action("add-playlist")
            elseif
                not has_value(o.paste_extensions, currentVideoExtension)
                and not has_value(o.paste_subtitles, currentVideoExtension)
            then
                trigger_paste_action("error-unsupported")
            elseif not file_exists(clip_file) then
                trigger_paste_action("error-missing")
            else
                trigger_paste_action("error-unknown")
            end
        end

        if action == "timestamp" then
            if filePath == nil then
                trigger_paste_action("error-time")
            elseif clip_time ~= nil then
                trigger_paste_action("file-seek")
            elseif clip_time == nil then
                trigger_paste_action("error-missingtime")
            elseif
                not has_value(o.paste_extensions, currentVideoExtension)
                and not has_value(o.paste_subtitles, currentVideoExtension)
            then
                trigger_paste_action("error-unsupported")
            elseif not file_exists(clip_file) then
                trigger_paste_action("error-missing")
            else
                trigger_paste_action("error-unknown")
            end
        end

        if action == "force" then
            if
                filePath ~= clip_file
                    and file_exists(clip_file)
                    and has_value(o.paste_extensions, currentVideoExtension)
                or filePath ~= clip_file and starts_protocol(o.paste_protocols, clip_file)
            then
                trigger_paste_action("load-file")
            elseif
                file_exists(clip_file) and filePath == clip_file
                or filePath == clip_file and starts_protocol(o.paste_protocols, clip_file)
            then
                trigger_paste_action("error-samefile")
            elseif
                not has_value(o.paste_extensions, currentVideoExtension)
                and not has_value(o.paste_subtitles, currentVideoExtension)
            then
                trigger_paste_action("error-unsupported")
            elseif not file_exists(clip_file) then
                trigger_paste_action("error-missing")
            else
                trigger_paste_action("error-unknown")
            end
        end
    end
end

mp.register_event("file-loaded", function()
    filePath, fileTitle = get_path()
    if clipboard_pasted == true then
        clip = get_clipboard()
        if not clip then
            msg.error("Clipboard is empty")
            return
        end
        clip, clip_file, clip_time, clip_table = parse_clipboard(clip)

        if #clip_table > 1 then
            for i = 1, #clip_table do
                if
                    file_exists(clip_table[i][1]) and has_value(o.paste_extensions, clip_table[i][3])
                    or starts_protocol(o.paste_protocols, clip_table[i][1])
                then
                    clip_file = clip_table[i][1]
                    clip_time = clip_table[i][2]
                    break
                end
            end
        end

        if filePath == clip_file and clip_time ~= nil then
            local video_duration = mp.get_property_number("duration")
            seekTime = clip_time + o.resume_offset

            if seekTime > video_duration then
                if o.osd_messages == true then
                    mp.osd_message(
                        "Time Paste Exceeds Video Length"
                            .. o.time_seperator
                            .. format_time(clip_time, o.osd_time_format[3], o.osd_time_format[2], o.osd_time_format[1])
                    )
                end
                msg.info("The time pasted exceeds the video length:\n" .. format_time(clip_time))
                return
            end

            if seekTime < 0 then
                seekTime = 0
            end

            mp.commandv("seek", seekTime, "absolute", "exact")
            clipboard_pasted = false
        end
    end
end)

mp.add_key_binding(nil, "copy", copy)
mp.add_key_binding(nil, "copy-specific", function()
    copy_specific(o.copy_specific_behavior)
end)
mp.add_key_binding(nil, "paste", paste)
mp.add_key_binding(nil, "paste-specific", function()
    paste_specific(o.paste_specific_behavior)
end)
