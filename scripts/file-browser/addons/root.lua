local mp = require("mp")
local msg = require("mp.msg")
local utils = require("mp.utils")
local fb = require("file-browser")

local config_path = mp.command_native({ "expand-path", "~~/script-opts/file-browser-root.json" })

local file = io.open(config_path, "r")
if not file then
    msg.error("failed to read file", config_path)
    return
end

local root_config = utils.parse_json(file:read("*a"))
if not root_config then
    msg.error("failed to parse contents of", config_path, "- Check the syntax is correct.")
    return
end

local function setup()
    for _, item in ipairs(root_config) do
        local priority = item.priority
        item.priority = nil
        fb.register_root_item(item, priority)
    end
end

return {
    api_version = "1.4.0",
    setup = setup,
    priority = -1000,
}
