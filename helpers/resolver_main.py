"""Single entry point for the frozen resolver bundle (helpers/bin/resolver.exe).

Why this exists: every Lua hook used to spawn ``python <helper>.py <url>``, which made the
player depend on whatever interpreter PATH happened to yield - the Hermes venv lacks
pycryptodome, the system Python 3.14 has it, and a stale ``__pycache__`` could shadow a
fresh edit. Freezing this module makes the bundle self-contained: one binary, no PATH, no
site-packages question. The Lua side still falls back to ``python <helper>.py`` when the
binary is missing, so a checkout without a build keeps working.

Usage (same contract as the helpers themselves - JSON on stdout, exit 0):
    resolver.exe <site> <url> [extra]
    resolver.exe --proxy-daemon          # Cyberfile serialising proxy
    resolver.exe --sites                 # list supported site keys
"""

from __future__ import annotations

import json
import sys

SITES = ("alldebrid", "bunkr", "cyberdrop", "cyberfile", "dood", "fileditch", "filester", "folder", "gofile", "lulustream", "mydaddy", "ppv", "timstreams", "turbocr")


def _module(site: str):
    """Import exactly one resolver.

    The imports are literal statements inside the branches on purpose: Nuitka only bundles
    modules it can see, and a module imported here runs only for the site actually
    requested - ``resolver.exe bunkr ...`` pays one import set instead of eight.
    """
    if site == "alldebrid":
        import alldebrid_resolver as module
    elif site == "bunkr":
        import bunkr_resolver as module
    elif site == "cyberdrop":
        import cyberdrop_resolver as module
    elif site == "cyberfile":
        import cyberfile_resolver as module
    elif site == "dood":
        import dood_resolver as module
    elif site == "fileditch":
        import fileditch_resolver as module
    elif site == "filester":
        import filester_resolver as module
    elif site == "folder":
        import folder_resolver as module
    elif site == "gofile":
        import gofile_resolver as module
    elif site == "lulustream":
        import lulustream_resolver as module
    elif site == "mydaddy":
        import mydaddy_resolver as module
    elif site == "ppv":
        import ppv_resolver as module
    elif site == "timstreams":
        import timstreams_resolver as module
    elif site == "turbocr":
        import turbocr_resolver as module
    else:
        return None
    return module


def _run(site: str, rest: list[str]) -> int:
    module = _module(site)
    if module is None:
        return 2
    if hasattr(module, "main"):  # helpers that own their argv-based CLI
        # Helpers that own their CLI (argparse-free but argv-based) keep it: set argv and
        # call main() so the frozen path and the script path cannot drift.
        module_path = getattr(module, "__file__", f"{site}_resolver.py")
        sys.argv = [module_path, *rest]
        module.main()
        return 0
    print(json.dumps(module.cli(*rest)))
    return 0


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    if args[0] == "--sites":
        print("\n".join(SITES))
        return 0
    if args[0] == "--proxy-daemon":
        # Spawned by cyberfile_resolver.ensure_proxy_daemon() when frozen.
        import cyberfile_resolver

        cyberfile_resolver.run_proxy_daemon()
        return 0
    if args[0] == "--ppv-proxy":
        import ppv_resolver

        ppv_resolver.run_proxy(int(args[1]), args[2], args[3] if len(args) > 3 else "")
        return 0
    if args[0] == "--timstreams-proxy":
        import timstreams_resolver

        timstreams_resolver.run_proxy(int(args[1]), args[2], args[3] if len(args) > 3 else "")
        return 0
    site, rest = args[0], args[1:]
    if site not in SITES:
        print(json.dumps({"success": False, "error": f"unknown site {site!r}; try --sites"}))
        return 2
    return _run(site, rest)


if __name__ == "__main__":
    raise SystemExit(main())