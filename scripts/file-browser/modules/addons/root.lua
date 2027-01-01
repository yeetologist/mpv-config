local g = require("modules.globals")

local root_parser = {
    name = "root",
    priority = math.huge,
    api_version = "1.0.0",
}

function root_parser:can_parse(directory)
    return directory == ""
end

function root_parser:parse()
    return g.root, {
        sorted = true,
        filtered = true,
    }
end

return root_parser
