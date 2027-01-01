if string.sub(package.config, 1, 1) ~= "\\" then
    return
end

local utils = require("mp.utils")

local function arm_quit_watchdog()
    local pid = mp.get_property_number("pid")
    if not pid then
        return
    end

    utils.subprocess_detached({
        args = {
            "cmd.exe",
            "/c",
            "ping 127.0.0.1 -n 2 >nul & taskkill /f /pid " .. pid .. " >nul 2>&1",
        },
    })
end

mp.register_event("shutdown", arm_quit_watchdog)
