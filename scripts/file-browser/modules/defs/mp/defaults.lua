local mp = {}

function mp.add_key_binding(_, _, _, _) end

function mp.add_forced_key_binding(_, _, _, _) end

function mp.add_timeout(_, _, _) end

function mp.create_osd_overlay(_) end

mp.commandv = require("mp").commandv

function mp.command_native(_, _) end

function mp.command_native_async(_, _) end

function mp.abort_async_command(_) end

function mp.get_property(_, _) end

function mp.get_property_bool(_, _) end

function mp.get_property_number(_, _) end

function mp.get_property_native(_, _) end

function mp.get_script_directory() end

function mp.get_script_name() end

function mp.observe_property(_, _, _) end

function mp.register_event(_, _) end

function mp.register_script_message(_, _) end

function mp.remove_key_binding(_) end

function mp.set_property(_, _) end

function mp.set_property_bool(_, _) end

function mp.set_property_number(_, _) end

function mp.set_property_native(_, _) end

return mp
