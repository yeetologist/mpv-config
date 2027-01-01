local mp = require("mp")
local msg = require("mp.msg")
local fb = require("file-browser")

local PLATFORM = fb.get_platform()

local function get_drives()
    local result, err = mp.command_native({
        name = "subprocess",
        playback_only = false,
        capture_stdout = true,
        args = { "fsutil", "fsinfo", "drives" },
    })
    if not result then
        return msg.error(err)
    end
    if result.status ~= 0 then
        return msg.error("could not read windows root")
    end

    local root = {}
    for drive in result.stdout:gmatch("(%a:)\\") do
        table.insert(root, drive .. "/")
    end
    return root
end

local function import_drives()
    if not fb.get_opt("auto_detect_windows_drives") or PLATFORM ~= "windows" then
        return
    end

    local drives = get_drives()
    if not drives then
        return
    end

    for _, drive in ipairs(drives) do
        fb.register_root_item(drive)
    end
end

local keybind = {
    key = "Ctrl+r",
    name = "import_root_drives",
    command = import_drives,
    parser = "root",
    passthrough = true,
}

return {
    api_version = "1.9.0",
    setup = import_drives,
    keybinds = { keybind },
}
