local compat = {}
compat.unpack = table.unpack or unpack
compat.environment = getfenv and getfenv(0) or _ENV

function compat.pack(...)
    local values = { n = select("#", ...) }
    for index = 1, values.n do
        values[index] = select(index, ...)
    end
    return values
end

return compat
