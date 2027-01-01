local compat = require("modules.compat")
local msg = require("mp.msg")

local g = require("modules.globals")

local parse_state_API = {}

function parse_state_API:yield(...)
    local co = coroutine.running()
    local is_browser = co == g.state.co

    local result = compat.pack(coroutine.yield(...))
    if is_browser and co ~= g.state.co then
        msg.verbose("browser no longer waiting for list - aborting parse for", self.directory)
        error(g.ABORT_ERROR)
    end
    return compat.unpack(result, 1, result.n)
end

function parse_state_API:is_coroutine_current()
    return coroutine.running() == g.state.co
end

return parse_state_API
