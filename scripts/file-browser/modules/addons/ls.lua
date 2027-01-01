local compat = require("modules.compat")
local mp = require("mp")
local msg = require("mp.msg")
local fb = require("file-browser")

local PLATFORM = fb.get_platform()

local ls = {
    priority = 109,
    api_version = "1.9.0",
    name = "ls",
    keybind_name = "file",
}

local function command(args, parse_state)
    local async = mp.command_native_async({
        name = "subprocess",
        playback_only = false,
        capture_stdout = true,
        capture_stderr = true,
        args = args,
    }, fb.coroutine.callback(30))

    local completed, _, cmd = parse_state:yield()
    if not completed then
        msg.warn("read timed out for:", compat.unpack(args))
        if async then
            mp.abort_async_command(async)
        end
        return nil
    end

    return cmd.status == 0 and cmd.stdout or nil
end

function ls:can_parse(directory)
    if not fb.get_opt("ls_parser") then
        return false
    end
    return PLATFORM ~= "windows" and directory ~= "" and not fb.get_protocol(directory)
end

function ls:parse(directory, parse_state)
    local list = {}
    local files = command({ "ls", "-1", "-p", "-A", "-N", "--zero", "-L", directory }, parse_state)

    if not files then
        return nil
    end

    for str in files:gmatch("%Z+") do
        local is_dir = str:sub(-1) == "/"
        msg.trace(str)

        table.insert(list, { name = str, type = is_dir and "dir" or "file" })
    end

    return list
end

return ls
