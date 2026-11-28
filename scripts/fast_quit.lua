-- fast_quit.lua
-- Prevents MPV from freezing or hanging on shutdown when streaming over cloud drives (WinFSP/rclone).
-- If the Windows kernel blocks the demuxer thread during quit, this detached watchdog terminates the stuck process after 1.5 seconds.

local utils = require 'mp.utils'

local function arm_quit_watchdog()
    local pid = mp.get_property_number("pid")
    if not pid then return end

    -- Detach a lightweight background watchdog: waits 1.5s then forces termination if mpv is still hung in kernel I/O
    utils.subprocess_detached({
        args = {
            "cmd.exe", "/c",
            "ping 127.0.0.1 -n 2 >nul & taskkill /f /pid " .. pid .. " >nul 2>&1"
        }
    })
end

mp.register_event("shutdown", arm_quit_watchdog)
