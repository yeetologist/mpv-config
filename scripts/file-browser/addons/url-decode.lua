local urldecode = {
    priority = 5,
    api_version = "1.0.0",
}

local decodeURI
do
    local char, gsub, tonumber = string.char, string.gsub, tonumber
    local function _(hex)
        return char(tonumber(hex, 16))
    end

    function decodeURI(s)
        s = gsub(s, "%%(%x%x)", _)
        return s
    end
end

function urldecode:can_parse(directory)
    return self.get_protocol(directory) ~= nil
end

function urldecode:parse(directory)
    local list, opts = self:defer(directory)
    opts = opts or {}
    if opts.directory and not self.get_protocol(opts.directory) then
        return list, opts
    end

    opts.directory_label = decodeURI(opts.directory_label or (opts.directory or directory))
    return list, opts
end

return urldecode
