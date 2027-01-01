local msg = require("mp.msg")
local utils = require("mp.utils")

local file_parser = {
    name = "file",
    priority = 110,
    api_version = "1.0.0",
}

function file_parser:can_parse(directory)
    return directory ~= ""
end

function file_parser:parse(directory)
    local new_list = {}
    local list1 = utils.readdir(directory, "dirs")
    if list1 == nil then
        return nil
    end

    for i = 1, #list1 do
        local item = list1[i]

        msg.trace(item .. "/")
        table.insert(new_list, { name = item .. "/", type = "dir" })
    end

    local list2 = utils.readdir(directory, "files")
    if list2 == nil then
        return nil
    end
    for i = 1, #list2 do
        local item = list2[i]

        msg.trace(item)
        table.insert(new_list, { name = item, type = "file" })
    end
    return new_list
end

return file_parser
