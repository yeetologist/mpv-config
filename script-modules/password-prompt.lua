local mp = require("mp")
local ok_input, input = pcall(require, "mp.input")

local M = {}

local function url_encode(str)
    return (
        tostring(str):gsub("([^%w%-_%.~])", function(c)
            return string.format("%%%02X", string.byte(c))
        end)
    )
end

local function attach_password(url, password)
    local cleaned = url:gsub("([#&])[pP][aA][sS][sS][wW][oO][rR][dD]=[^&#]*", function(sep)
        return sep == "#" and "#" or ""
    end)
    cleaned = cleaned:gsub("#&", "#"):gsub("#$", "")
    local sep = cleaned:find("#", 1, true) and "&" or "#"
    return cleaned .. sep .. "password=" .. url_encode(password)
end

function M.prompt_and_reload(label, url)
    if not url or url == "" then
        return
    end
    if not ok_input or not input or not input.get then
        mp.osd_message("⚠ " .. label .. ": Password required (append #password=... to URL)", 5)
        return
    end

    mp.add_timeout(0.05, function()
        input.get({
            prompt = "🔑 " .. label .. " password (paste & Enter): ",
            id = "mpv-resolver-password",
            submit = function(text)
                input.terminate()
                local pw = (text or ""):gsub("^%s+", ""):gsub("%s+$", "")
                if pw == "" then
                    mp.osd_message("Password entry cancelled", 2)
                    return
                end
                local next_url = attach_password(url, pw)
                mp.osd_message("🔓 " .. label .. ": Retrying with password...", 3)
                mp.commandv("loadfile", next_url, "replace")
            end,
        })
    end)
end

return M
