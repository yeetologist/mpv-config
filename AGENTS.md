# AGENTS.md — LLM & Developer Guide for `mpv-config`

Rules, architecture invariants, and verification workflows for AI agents and contributors working on this repository.

> **PUBLIC REPOSITORY (`yeetologist/mpv-config`, branch `master`)**
> Never commit personal paths (`C:\Users\...`), API keys, cookies, tokens, passwords, or `testing_links.txt`. Always inspect `git status` and `git diff --cached` before committing.

---

## 1. Architecture Map

| Path | Role |
|---|---|
| `mpv.conf` | Video/audio/subtitle/screenshot settings and profiles (sets `keep-open=yes`). |
| `input.conf` | **Single source of truth** for all global keybinds (148 unique bindings, 0 duplicates). |
| `scripts/resolvers.lua` | Unified `on_load` hook for all 15 site & folder resolvers. Priority `5` = folders/albums/magnets (`.m3u8` expansion); Priority `10` = single-file hosters, live streams, CDN header/redirect injection. |
| `scripts/ppv-chat.lua` | Toggleable (`C`) right-side `ppv.st` live chat ASS overlay (spawns `helpers/ppv_chat.ts`). |
| `scripts/SmartCopyPaste.lua` | Clipboard paste/copy with JDownloader-style URL extraction (`extract_urls_jd`) and local-path fallback. |
| `scripts/file-browser/` | Vendored copy of `CogentRedTester/mpv-file-browser` (not a git submodule). Keep vanilla where possible. |
| `script-modules/password-prompt.lua` | Native `mp.input` password prompt; reloads URL with `#password=<encoded>`. |
| `script-modules/extended-menu.lua` | Shared UI menu module used by `command_palette.lua` and others. |
| `script-opts/` | Per-script `.conf` files plus `stream_info_helper.ts` (Bun thumbnail/URL helper). |
| `helpers/resolver_main.ts` | Bun CLI dispatcher (`bun helpers/resolver_main.ts <site> <url>`) for all 14 resolvers & proxy daemons. |
| `helpers/<site>_resolver.ts` | Site-specific resolvers (ports of JDownloader plugins). |
| `helpers/lib/` | Shared libs: `env.ts`, `deadline.ts`, `http.ts`, `html.ts`, `playwright.ts`, `cyberfile_proxy.ts`. |
| `helpers/jd_sync.ts` / `jd_sync_cron.ts` | Syncs JDownloader mirror domain/API facts into `// JD-SYNC` blocks. |

---

## 2. Non-Negotiable Rules & Invariants

1. **Keep resolvers unified in `scripts/resolvers.lua`:**
   - Do **not** split hooks back into separate `scripts/*-resolver.lua` files. Each standalone `.lua` script spawns its own LuaJIT VM + OS thread on mpv startup.
2. **All global keybinds live in `input.conf`:**
   - Lua scripts MUST set default global keybinds to `nil` (or leave them unbound) and expose `script-binding` / `script-message` targets.
   - Never add duplicate keybinds in `input.conf`.
3. **Zero-build TypeScript on Bun only:**
   - No Python, no Go, no build/compilation step (no Nuitka/PyInstaller).
   - Lua hooks invoke `os.getenv("MPV_BUN") or "bun"` with `helpers/resolver_main.ts`.
4. **Always enforce deadlines in Bun helpers:**
   - mpv's `subprocess` call has no timeout and blocks `on_load`. Every network/browser resolver MUST use `helpers/lib/deadline.ts`.
5. **Pixeldrain CDN routing is non-negotiable:**
   - Playback URLs MUST always route through `cdn.pixeldrain.eu.cc` (never revert to direct `pixeldrain.com/api/file/...`).
6. **`script-modules/` require explicit `package.path`:**
   - mpv does **not** automatically add `~~/script-modules/?.lua` to `package.path`. Any script doing `require '<mod>'` MUST prepend:
     ```lua
     package.path = mp.command_native({"expand-path", "~~/script-modules/?.lua"}) .. ";" .. package.path
     ```
7. **Password-protected links protocol:**
   - Bun resolvers return JSON `{ error: "...", password_required: true }` on exit `0` (or non-empty stdout JSON).
   - `scripts/resolvers.lua` detects `data.password_required` and invokes `password_prompt.prompt_and_reload(label, path)`, which appends `#password=<url-encoded>` and reloads so `SimpleHistory` remembers it.
8. **Environment & secrets:**
   - Load optional config via `helpers/lib/env.ts` (loads `<repo>/.env` regardless of mpv's working directory; OS env vars override `.env`).
   - Never commit `.env`, `alldebrid_key.txt`, `cookies.txt`, `cookies.json`, `passwords.txt`, `gofile_token.txt`, `cyberfile_proxy.token`, or `testing_links.txt` (all gitignored).
   - Update `.env.example` whenever adding a new env var.
9. **Preserve `// JD-SYNC` blocks:**
   - Keep `// JD-SYNC` comment markers intact in `helpers/*_resolver.ts` so `bun helpers/jd_sync.ts --pull --check` / `--apply` continues working.
10. **Code style (TypeScript):**
    - Strict TS (`tsconfig.json`), formatted/linted with Biome (`biome.json`: 4-space indent, single quotes, 120-char line width).

---

## 3. Common Development Recipes

### Add a New Site Resolver
1. Create `helpers/<site>_resolver.ts` exporting an async resolver function returning JSON (`{ url, headers?, title?, error?, password_required? }` or `.m3u8` path for folders). Use `helpers/lib/deadline.ts` and `helpers/lib/http.ts`.
2. Register `<site>` in `helpers/resolver_main.ts`.
3. Add a URL matcher and handler in `scripts/resolvers.lua` (priority `5` for multi-file folders/albums, priority `10` for single-file hosters/streams).
4. Run `bun run typecheck`, `bun run lint`, test directly with `bun helpers/resolver_main.ts <site> "<url>"`, and run the headless mpv smoke test below.

### Add or Change a Keybind
1. Add/edit the binding in `input.conf` (verify no other line binds the same key).
2. Ensure the corresponding Lua script uses `nil` as its default keybind and registers `mp.add_key_binding(nil, "<name>", fn)`.

### Update Vendored `scripts/file-browser/`
- `scripts/file-browser/` is vendored from `https://github.com/CogentRedTester/mpv-file-browser` (no git submodule).
- Keep local customizations in `script-opts/file_browser.conf`, `script-opts/file-browser-keybinds.json`, and `input.conf` (`TAB script-binding file_browser/browse-files`) so upstream files remain 100% vanilla.

---

## 4. Verification & Testing

Run these after every edit before committing:

### TypeScript Typecheck & Lint
```powershell
bun run typecheck   # tsc --noEmit
bun run lint        # biome check
```

### Headless `mpv` Full-Config Smoke Test
> **CRITICAL:** `mpv.conf` sets `keep-open=yes`. You **MUST** pass `--keep-open=no --idle=no`, otherwise headless `mpv` will hang indefinitely!

```powershell
mpv --config-dir="$env:APPDATA\mpv" --keep-open=no --idle=no --vo=null --ao=null --length=0.05 --msg-level=all=error "av://lavfi:color=c=black:s=16x16:d=0.05"
```
Expect exit code `0` and zero Lua errors.

### Isolated Lua Unit Test (using mpv's LuaJIT)
```powershell
mpv --no-config --load-scripts=no --vo=null --ao=null --idle=no --keep-open=no --script="path\to\test.lua" "av://lavfi:color=c=black:s=16x16:d=0.05"
```

### Direct Resolver & Link Tests
```powershell
bun helpers/resolver_main.ts <site> "<url>"
bun run test:links                          # requires local gitignored testing_links.txt
bun helpers/jd_sync.ts --pull --check       # requires JD_MIRROR env var
```

### Startup Profiling Note
`scripts/fast_quit.lua` runs a ~1s shutdown watchdog on exit, so wall-clock `Measure-Command { mpv ... }` includes shutdown wait. Real mpv startup to first frame is ~280–300ms; measure with `--msg-level=cplayer=v` timestamps rather than total process exit time.
