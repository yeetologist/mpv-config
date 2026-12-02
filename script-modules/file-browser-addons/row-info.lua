--[[
    file-browser addon: shows size, modified date and watch progress after each local file name.
    Progress comes from SimpleHistory's ~~/mpvHistory.log (last entry per path wins).
]]--

local mp = require 'mp'
local utils = require 'mp.utils'
local fb = require 'file-browser'

local HISTORY = mp.command_native({'expand-path', '~~/mpvHistory.log'})

---@type ParserConfig
local row_info = {
    priority = 85,
    api_version = '1.0.0',
}

local function key(path) return path:gsub('/', '\\'):lower() end

local function fmt_size(n)
    for _, u in ipairs({'GB', 'MB', 'KB'}) do
        local div = u == 'GB' and 2^30 or u == 'MB' and 2^20 or 2^10
        if n >= div then return string.format('%.1f %s', n / div, u) end
    end
    return n .. ' B'
end

local function fmt_progress(time, length)
    if not length or length <= 0 or not time or time <= 0 then return nil end
    local pct = time / length * 100
    if pct >= 90 then return '✓' end
    return string.format('▶ %d%%', pct)
end

-- returns path, length, time for a history line, or nil
local function parse_line(line)
    local path, len, t = line:match('^%[.-%] (.-) | length=([%d.]+) | time=([%d.]+)')
    if path then return path, tonumber(len), tonumber(t) end
end

local function load_history()
    local map = {}
    local f = io.open(HISTORY, 'r')
    if not f then return map end
    for line in f:lines() do
        local path, len, t = parse_line(line)
        if path then map[key(path)] = {len, t} end
    end
    f:close()
    return map
end

function row_info:can_parse(directory)
    return directory ~= '' and fb.get_protocol(directory) == nil
end

---@async
function row_info:parse(directory)
    local list, opts = self:defer(directory)
    if not list then return list, opts end
    local dir = opts and opts.directory or directory
    local history = load_history()

    for _, item in ipairs(list) do
        if item.type == 'file' and not item.ass then
            local path = fb.get_full_path(item, dir)
            local info = utils.file_info(path)
            if info then
                local parts = {fmt_size(info.size), os.date('%Y-%m-%d', info.mtime)}
                local h = history[key(path)]
                parts[#parts+1] = h and fmt_progress(h[2], h[1]) or nil
                item.ass = fb.ass_escape(item.label or item.name)
                    .. '{\\c&H888888&}\\h\\h' .. table.concat(parts, ' · ')
            end
        end
    end
    return list, opts
end

row_info._test = {fmt_size = fmt_size, fmt_progress = fmt_progress, parse_line = parse_line, key = key}
return row_info
