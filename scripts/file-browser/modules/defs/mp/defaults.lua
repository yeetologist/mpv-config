local mp = {}

function mp.add_key_binding(key, name_or_fn, fn, flags) end

function mp.add_forced_key_binding(key, name_or_fn, fn, flags) end

function mp.add_timeout(seconds, fn, disabled) end

function mp.create_osd_overlay(format) end

function mp.commandv(...) end

function mp.command_native(t, def) end

function mp.command_native_async(t, cb) end

function mp.abort_async_command(t) end

function mp.get_property(name, def) end

function mp.get_property_bool(name, def) end

function mp.get_property_number(name, def) end

function mp.get_property_native(name, def) end

function mp.get_script_directory() end

function mp.get_script_name() end

function mp.observe_property(name, type, fn) end

function mp.register_event(name, fn) end

function mp.register_script_message(name, fn) end

function mp.remove_key_binding(name) end

function mp.set_property(name, value) end

function mp.set_property_bool(name, value) end

function mp.set_property_number(name, value) end

function mp.set_property_native(name, value) end

return mp