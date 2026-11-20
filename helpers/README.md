# mpv resolvers — how the pieces fit

Twelve site resolvers (Python) behind thirteen Lua hooks, plus two compiled helpers.

```
scripts/<site>-resolver.lua      on_load hook: match URL -> call helper -> set stream-open-filename
helpers/<site>_resolver.py       one resolver per site; stdlib only (Mega needs pycryptodome)
helpers/_deadline.py             hard wall-clock ceiling (mpv's subprocess has no timeout)
helpers/bin/resolver.exe         frozen bundle of all twelve (Nuitka), preferred by the hooks
helpers/proxy/main.go            Go rewrite of the Cyberfile serialising proxy
helpers/bin/cyberfile-proxy.exe  its build output; token + upstream allowlist
helpers/jd_sync.py               pull JDownloader facts into the JD-SYNC blocks
helpers/jd_sync_cron.py          cron entry point (quiet when upstream has not moved)
helpers/build_exe.ps1            rebuild resolver.exe
```

## Interpreter policy

The hooks prefer `helpers/bin/resolver.exe`; if it is missing **or firewalled**, they fall back
to `python helpers/<site>_resolver.py`. `MPV_PYTHON` overrides the interpreter name.

A per-process firewall (simplewall on this machine) blocks a freshly built binary until it is
allowlisted. That shows up as `WinError 10013` inside the resolver's JSON, which is exactly what
the Lua fallback keys on. Allowlist these two paths in simplewall to get the compiled paths:

```
%APPDATA%\mpv\helpers\bin\resolver.exe
%APPDATA%\mpv\helpers\bin\cyberfile-proxy.exe
```

## Rebuilding

```powershell
# frozen bundle -> helpers/bin/resolver.exe
pwsh -File helpers\build_exe.ps1

# Go proxy -> helpers/bin/cyberfile-proxy.exe
go build -ldflags="-s -w" -C helpers\proxy -o ..\bin\cyberfile-proxy.exe .
```

`helpers/bin/` is git-ignored: it is a build artifact, reproducible from the sources above.

## Upstream parity (JDownloader mirror)

The resolvers are ports of JDownloader plugins, so the mirror is the authority:

```bash
python helpers/jd_sync.py --pull --check     # report drift, exit 1 when upstream moved
python helpers/jd_sync.py --pull --apply     # rewrite the JD-SYNC blocks
```

Auto-applied: Bunkr main/album/dead domains (both helpers), Saint domains, the Pixeldrain host
regex, the AllDebrid API base, the LuluStream domain and dead-domain sets. Everything else — endpoints, regexes, status codes — is reported
as a note for a human, because those need a diff read, not a sed.

Cron (`mpv resolvers: JD mirror sync`, every 3 days at 21:30) is two stages:

1. `scripts/jd_sync_cron.py` (job script, no LLM) — pull, apply the generated blocks, commit.
2. an agent pass — reads the upstream plugin diff since the last `sync: JDownloader mirror <sha>`
   commit and ports the behavioural changes a script cannot judge: endpoints, API versions,
   regexes, status codes, headers, new domains. It writes with the streaming rules in mind
   (no chunk limits, no premium gating, keep `_deadline` ceilings, JSON contract intact) and
   treats **cdn.pixeldrain.eu.cc as non-negotiable** — playback never goes to pixeldrain.com,
   which enforces the 6 GB limit. Each port is cited as `hoster/X.java:<line>` and verified
   with `py_compile`, an mpv load test and a real resolver run before it commits.

`scripts/jd_sync_monitor.py` (the job's monitor) hashes the twelve tracked plugin files plus the
JD-SYNC blocks; identical output skips the agent entirely, so a day where the mirror bot commits
but no plugin changed costs nothing and says nothing.