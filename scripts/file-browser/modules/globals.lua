local mp = require("mp")
local o = require("modules.options")

local globals = {}

globals.API_VERSION = "1.9.0"

globals.PLATFORM = mp.get_property_native("platform")
if not globals.PLATFORM then
    local _ = {}
    if mp.get_property_native("options/vo-mmcss-profile", _) ~= _ then
        globals.PLATFORM = "windows"
    elseif mp.get_property_native("options/macos-force-dedicated-gpu", _) ~= _ then
        globals.PLATFORM = "darwin"
    else
        globals.PLATFORM = "other"
    end
end

assert(mp.create_osd_overlay, "Script requires minimum mpv version 0.33")

globals.ass = mp.create_osd_overlay("ass-events")
globals.ass.res_y = 720 / o.scaling_factor_base

local BASE_FONT_SIZE = 25

globals.ASS_ALIGNMENT_MATRIX = {
    top = { left = 7, center = 8, right = 9 },
    center = { left = 4, center = 5, right = 6 },
    bottom = { left = 1, center = 2, right = 3 },
}

globals.ALIGN_X = o.align_x == "auto" and mp.get_property("osd-align-x", "left") or o.align_x
globals.ALIGN_Y = o.align_y == "auto" and mp.get_property("osd-align-y", "top") or o.align_y

globals.style = {
    global = ([[{\an%d}]]):format(globals.ASS_ALIGNMENT_MATRIX[globals.ALIGN_Y][globals.ALIGN_X]),

    header = ([[{\r\q2\b%s\fs%d\fn%s\c&H%s&}]]):format(
        (o.font_bold_header and "1" or "0"),
        o.scaling_factor_header * BASE_FONT_SIZE,
        o.font_name_header,
        o.font_colour_header
    ),
    body = ([[{\r\q2\fs%d\fn%s\c&H%s&}]]):format(BASE_FONT_SIZE, o.font_name_body, o.font_colour_body),
    footer_header = ([[{\r\q2\fs%d\fn%s\c&H%s&}]]):format(
        o.scaling_factor_wrappers * BASE_FONT_SIZE,
        o.font_name_wrappers,
        o.font_colour_wrappers
    ),

    multiselect = ([[{\c&H%s&}]]):format(o.font_colour_multiselect),
    selected = ([[{\c&H%s&}]]):format(o.font_colour_selected),
    playing = ([[{\c&H%s&}]]):format(o.font_colour_playing),
    playing_selected = ([[{\c&H%s&}]]):format(o.font_colour_playing_multiselected),
    warning = ([[{\c&H%s&}]]):format(o.font_colour_escape_chars),

    indent = ([[{\alpha&H%s}]]):format("ff"),
    cursor = ([[{\fn%s\c&H%s&}]]):format(o.font_name_cursor, o.font_colour_cursor),
    cursor_select = ([[{\fn%s\c&H%s&}]]):format(o.font_name_cursor, o.font_colour_multiselect),
    cursor_deselect = ([[{\fn%s\c&H%s&}]]):format(o.font_name_cursor, o.font_colour_selected),
    folder = ([[{\fn%s}]]):format(o.font_name_folder),
    selection_marker = ([[{\alpha&H%s}]]):format(o.font_opacity_selection_marker),
}

globals.state = {
    list = {},
    selected = 1,
    hidden = true,
    flag_update = false,
    keybinds = nil,

    directory = nil,
    directory_label = nil,
    prev_directory = "",
    empty_text = "Empty Directory",
    co = nil,

    multiselect_start = nil,
    initial_selection = nil,
    selection = {},
}

globals.parsers = {}

globals.parse_states = setmetatable({}, { __mode = "k" })

globals.extensions = {}

globals.sub_extensions = {}

globals.audio_extensions = {}

globals.parseable_extensions = {}

globals.path_substitutions = {}

globals.current_file = {
    directory = nil,
    name = nil,
    path = nil,
    original_path = nil,
}

globals.root = {}

globals.history = {
    list = {},
    size = 0,
    position = 0,
}

globals.directory_stack = {
    stack = {},
    position = 0,
}

globals.compatible_file_extensions = {
    "264",
    "265",
    "3g2",
    "3ga",
    "3ga2",
    "3gp",
    "3gp2",
    "3gpp",
    "3iv",
    "a52",
    "aac",
    "adt",
    "adts",
    "ahn",
    "aif",
    "aifc",
    "aiff",
    "amr",
    "ape",
    "asf",
    "au",
    "avc",
    "avi",
    "awb",
    "ay",
    "bmp",
    "cue",
    "divx",
    "dts",
    "dtshd",
    "dts-hd",
    "dv",
    "dvr",
    "dvr-ms",
    "eac3",
    "evo",
    "evob",
    "f4a",
    "flac",
    "flc",
    "fli",
    "flic",
    "flv",
    "gbs",
    "gif",
    "gxf",
    "gym",
    "h264",
    "h265",
    "hdmov",
    "hdv",
    "hes",
    "hevc",
    "jpeg",
    "jpg",
    "kss",
    "lpcm",
    "m1a",
    "m1v",
    "m2a",
    "m2t",
    "m2ts",
    "m2v",
    "m3u",
    "m3u8",
    "m4a",
    "m4v",
    "mk3d",
    "mka",
    "mkv",
    "mlp",
    "mod",
    "mov",
    "mp1",
    "mp2",
    "mp2v",
    "mp3",
    "mp4",
    "mp4v",
    "mp4v",
    "mpa",
    "mpe",
    "mpeg",
    "mpeg2",
    "mpeg4",
    "mpg",
    "mpg4",
    "mpv",
    "mpv2",
    "mts",
    "mtv",
    "mxf",
    "nsf",
    "nsfe",
    "nsv",
    "nut",
    "oga",
    "ogg",
    "ogm",
    "ogv",
    "ogx",
    "opus",
    "pcm",
    "pls",
    "png",
    "qt",
    "ra",
    "ram",
    "rm",
    "rmvb",
    "sap",
    "snd",
    "spc",
    "spx",
    "svg",
    "thd",
    "thd+ac3",
    "tif",
    "tiff",
    "tod",
    "trp",
    "truehd",
    "true-hd",
    "ts",
    "tsa",
    "tsv",
    "tta",
    "tts",
    "vfw",
    "vgm",
    "vgz",
    "vob",
    "vro",
    "wav",
    "weba",
    "webm",
    "webp",
    "wm",
    "wma",
    "wmv",
    "wtv",
    "wv",
    "x264",
    "x265",
    "xvid",
    "y4m",
    "yuv",
}

globals.ABORT_ERROR = {
    msg = "browser is no longer waiting for list - aborting parse",
}

return globals
