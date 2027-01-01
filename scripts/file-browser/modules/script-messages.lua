local compat = require("modules.compat")
local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")

local g = require("modules.globals")
local fb_utils = require("modules.utils")
local scanning = require("modules.navigation.scanning")

local script_messages = {}

function script_messages.get_directory_contents(directory, response_str)
    fb_utils.coroutine.run(function()
        if not directory then
            msg.error("did not receive a directory string")
            return
        end
        if not response_str then
            msg.error("did not receive a response string")
            return
        end

        directory = mp.command_native({ "expand-path", directory }, "")
        if directory ~= "" then
            directory = fb_utils.resolve_path_substitution(fb_utils.fix_path(directory, true))
        end

        msg.verbose(
            ("recieved %q from 'get-directory-contents' script message - returning result to %q"):format(
                directory,
                response_str
            )
        )

        local list, opts = scanning.scan_directory(directory, { source = "script-message" })
        if opts then
            opts.API_VERSION = g.API_VERSION
        end

        local list_str, err = fb_utils.format_json_safe(list)
        if not list_str then
            msg.error(err)
        end

        local opts_str, err2 = fb_utils.format_json_safe(opts)
        if not opts_str then
            msg.error(err2)
        end

        mp.commandv("script-message", response_str, list_str or "", opts_str or "")
    end)
end

function script_messages.chain(...)
    local command = compat.pack("script-message", ...)
    for i, v in ipairs(command) do
        if v == "=>" then
            command[i] = "script-message"
        end
    end
    mp.commandv(compat.unpack(command))
end

function script_messages.delay_command(delay, ...)
    local command = compat.pack(...)
    local success, err = pcall(mp.add_timeout, fb_utils.evaluate_string("return " .. delay), function()
        mp.commandv(compat.unpack(command))
    end)
    if not success then
        return msg.error(err)
    end
end

function script_messages.conditional_command(condition, ...)
    local command = compat.pack(...)
    fb_utils.coroutine.run(function()
        if fb_utils.evaluate_string("return " .. condition) == true then
            mp.commandv(compat.unpack(command))
        end
    end)
end

function script_messages.evaluate_expressions(...)
    local args = compat.pack(...)
    fb_utils.coroutine.run(function()
        for i, arg in ipairs(args) do
            args[i] = arg:gsub("(!+)(%b{})", function(lead, expression)
                if #lead % 2 == 0 then
                    return string.rep("!", math.floor(#lead / 2)) .. expression
                end

                local eval = fb_utils.evaluate_string("return " .. expression:sub(2, -2))
                return type(eval) == "table" and utils.to_string(eval) or tostring(eval)
            end)
        end

        mp.commandv(compat.unpack(args))
    end)
end

function script_messages.run_statement(...)
    local statement = table.concat(compat.pack(...), "\n")
    fb_utils.coroutine.run(fb_utils.evaluate_string, statement)
end

return script_messages
