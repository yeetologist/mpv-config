local utils = require("mp.utils")
local opt = require("mp.options")

local o = {
    root = "~/",

    auto_detect_windows_drives = true,

    root_separators = ",",

    num_entries = 20,

    history_size = 100,

    wrap = false,

    filter_files = true,

    concurrent_recursion = true,

    max_concurrency = 16,

    custom_keybinds = true,
    custom_keybinds_file = "~~/script-opts/file-browser-keybinds.json",

    extension_blacklist = "",

    extension_whitelist = "",

    audio_extensions = "mka,dts,dtshd,dts-hd,truehd,true-hd",

    subtitle_extensions = "etf,etf8,utf-8,idx,sub,srt,rt,ssa,ass,mks,vtt,sup,scc,smi,lrc,pgs",

    filter_dot_dirs = "auto",
    filter_dot_files = "auto",

    substitute_backslash = false,

    normalise_backslash = "auto",

    cache = false,

    autoload = false,

    autoload_save_current = true,

    default_to_working_directory = false,

    default_to_last_opened_directory = false,

    save_last_opened_directory = false,
    last_opened_directory_file = "~~state/file_browser-last_opened_directory",

    skip_protocol_schemes = true,

    cursor_follows_playing_item = false,

    home_label = true,

    map_bd_device = true,
    map_dvd_device = true,
    map_cdda_device = true,

    map_archive_paths = true,

    folder_icon = [[{\p1}m 6.52 0 l 1.63 0 b 0.73 0 0.01 0.73 0.01 1.63 l 0 11.41 b 0 12.32 0.73 13.05 1.63 13.05 l 14.68 13.05 b 15.58 13.05 16.31 12.32 16.31 11.41 l 16.31 3.26 b 16.31 2.36 15.58 1.63 14.68 1.63 l 8.15 1.63{\p0}\h]],
    cursor_icon = [[{\p1}m 14.11 6.86 l 0.34 0.02 b 0.25 -0.02 0.13 -0 0.06 0.08 b -0.01 0.16 -0.02 0.28 0.04 0.36 l 3.38 5.55 l 3.38 5.55 3.67 6.15 3.81 6.79 3.79 7.45 3.61 8.08 3.39 8.5l 0.04 13.77 b -0.02 13.86 -0.01 13.98 0.06 14.06 b 0.11 14.11 0.17 14.13 0.24 14.13 b 0.27 14.13 0.31 14.13 0.34 14.11 l 14.11 7.28 b 14.2 7.24 14.25 7.16 14.25 7.07 b 14.25 6.98 14.2 6.9 14.11 6.86{\p0}\h]],
    cursor_icon_flipped = [[{\p1}m 0.13 6.86 l 13.9 0.02 b 14 -0.02 14.11 -0 14.19 0.08 b 14.26 0.16 14.27 0.28 14.21 0.36 l 10.87 5.55 l 10.87 5.55 10.44 6.79 10.64 8.08 10.86 8.5l 14.21 13.77 b 14.27 13.86 14.26 13.98 14.19 14.06 b 14.14 14.11 14.07 14.13 14.01 14.13 b 13.97 14.13 13.94 14.13 13.9 14.11 l 0.13 7.28 b 0.05 7.24 0 7.16 0 7.07 b 0 6.98 0.05 6.9 0.13 6.86{\p0}\h]],

    addons = true,
    addon_directory = "~~/script-modules/file-browser-addons",

    ls_parser = true,

    windir_parser = true,

    module_directory = "~~/script-modules",

    toggle_idlescreen = false,

    set_user_data = true,

    set_shared_script_properties = false,

    align_x = "left",
    align_y = "top",

    format_string_header = [[{\fnMonospace}[%i/%x]%^ %q\N------------------------------------------------------------------]],
    format_string_topwrapper = "...",
    format_string_bottomwrapper = "...",

    font_bold_header = true,
    font_opacity_selection_marker = "99",

    scaling_factor_base = 1,
    scaling_factor_header = 1.4,
    scaling_factor_wrappers = 1,

    font_name_header = "",
    font_name_body = "",
    font_name_wrappers = "",
    font_name_folder = "",
    font_name_cursor = "",

    font_colour_header = "00ccff",
    font_colour_body = "ffffff",
    font_colour_wrappers = "00ccff",
    font_colour_cursor = "00ccff",
    font_colour_escape_chars = "413eff",

    font_colour_multiselect = "fcad88",
    font_colour_selected = "fce788",
    font_colour_playing = "33ff66",
    font_colour_playing_multiselected = "22b547",
}

opt.read_options(o, "file_browser")

o.set_shared_script_properties = o.set_shared_script_properties and utils.shared_script_property_set

return o
