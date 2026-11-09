"""Hard wall-clock deadline for a resolver's main work.

mpv's ``subprocess`` command has no timeout option (verified against mpv
v0.41.0: "Command subprocess: no argument timeout."), and an ``on_load`` hook
blocks the player until the helper exits. So every helper runs its resolution
in a daemon thread and prints a failure JSON when the deadline passes: a
wedged site or a hung socket can never freeze mpv indefinitely, and the Lua
side still receives the ``{"success": false, "error": ...}`` shape it expects
on stdout with exit code 0.
"""

from __future__ import annotations

import json
import os
import sys
import threading


def run(fn, seconds: float, label: str):
    """Run *fn* with a hard deadline; print a failure JSON and exit if it overruns."""
    box: dict = {}

    def target() -> None:
        try:
            box["value"] = fn()
        except BaseException as exc:  # noqa: BLE001 - reported to stdout, never raised
            box["error"] = exc

    worker = threading.Thread(target=target, daemon=True)
    worker.start()
    worker.join(seconds)

    if worker.is_alive():
        print(json.dumps({"success": False, "error": f"{label} timed out after {seconds:g}s"}))
        sys.stdout.flush()
        os._exit(0)
    if "error" in box:
        print(json.dumps({"success": False, "error": f"{label} crashed: {box['error']}"}))
        sys.stdout.flush()
        os._exit(0)

    value = box.get("value")
    if value is None:
        return {"success": False, "error": f"{label} returned no result"}
    return value
