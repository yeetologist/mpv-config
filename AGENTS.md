# AGENTS.md — LLM & Developer Guide for `mpv-config`

Rules, invariants, and verification commands for AI agents and contributors.

> **PUBLIC REPOSITORY (`yeetologist/mpv-config`, branch `master`)**
> Never commit personal paths (`C:\Users\...`), API keys, cookies, tokens, passwords, or `testing_links.txt`. Check `git status` before committing.

## Architecture

- `input.conf` — Single source of truth for all global keybinds (0 duplicates).
- `scripts/resolvers.lua` — Unified `on_load` hook: 15 hand-tuned resolvers + dynamic AllDebrid host cache + O(1) `script-modules/jd_registry.lua` dispatch (priority `5` = folders/albums/crawlers/magnets → `.m3u8`; priority `10` = single-file hosters, live streams, CDN header/redirect injection).
- `helpers/resolver_main.ts` — Bun CLI dispatcher (`bun helpers/resolver_main.ts <site> <url>`, `jd <plugin> <url>`, `jd-crawl <plugin> <url>`, `--refresh-ad-hosts`).
- `helpers/engines/` & `helpers/plugins/{hosters,decrypters}/` — Shared JDownloader family/spec engines and bespoke standalone ports driven by `helpers/generated/jd_catalog.json` & `jd_plugin_specs.json`.
- `helpers/lib/` — Shared `env.ts`, `deadline.ts`, `http.ts`, `html.ts`, `playwright.ts`, `cookies.ts`, `unpack.ts`, `playlist.ts`, `chain.ts`, `spec_loader.ts`, `cyberfile_proxy.ts`, `stream_proxy.ts`.

## Rules & Invariants

1. **Keep resolvers unified & O(1)-routed in `scripts/resolvers.lua`:** Do not split back into separate `scripts/*-resolver.lua` files (each `.lua` script spawns its own LuaJIT VM + OS thread on startup). Parse the hostname once and dispatch via O(1) domain hash tables (`HOST_MAP[clean_host]`) instead of chaining sequential `if url:match(...)` regexes when adding new hosters; keep `helpers/resolver_main.ts` using lazy dynamic `await import()`.
2. **All global keybinds live in `input.conf`:** Lua scripts MUST set default keybinds to `nil` (or unbound) and expose `script-binding` / `script-message` targets. Never add duplicate bindings in `input.conf`.
3. **Zero-build TypeScript on Bun only:** No Python, Go, or build step. Lua invokes `os.getenv("MPV_BUN") or "bun"` with `helpers/resolver_main.ts`.
4. **Enforce deadlines in helpers:** mpv's `subprocess` has no timeout and blocks `on_load`. Every network/browser resolver MUST use `helpers/lib/deadline.ts`.
5. **Pixeldrain CDN routing:** Playback MUST always route through `cdn.pixeldrain.eu.cc`.
6. **`script-modules/` require explicit `package.path`:** mpv does not auto-add `~~/script-modules/?.lua`. Any script requiring from `script-modules/` MUST prepend:
   ```lua
   package.path = mp.command_native({"expand-path", "~~/script-modules/?.lua"}) .. ";" .. package.path
   ```
7. **Password-protected links:** Return `{ error: "...", password_required: true }` from the Bun resolver; `scripts/resolvers.lua` delegates to `password-prompt.lua`.
8. **Env & secrets:** Read config via `helpers/lib/env.ts` (loads `<repo>/.env` regardless of CWD; OS env overrides `.env`). Update `.env.example` when adding new env vars.
9. **Preserve `// JD-SYNC` blocks** in `helpers/resolvers/*.ts`.
10. **TS style:** Strict TypeScript (`tsconfig.json`), Biome formatting (`biome.json`: 4 spaces, single quotes, 120 cols).

## Adding a Site Resolver

1. **Check `yt-dlp` first:** Before writing a custom resolver for a new domain, query `yt-dlp --list-extractors` (or test `yt-dlp --simulate "<url>"`). If `yt-dlp` already supports it cleanly, do **not** add a custom resolver — let mpv's built-in `ytdl_hook` handle it.
2. Add `helpers/resolvers/<site>.ts` using `helpers/lib/deadline.ts` and `helpers/lib/http.ts`.
3. Register `<site>` in `helpers/resolver_main.ts`.
4. Add the URL matcher/handler in `scripts/resolvers.lua` (priority `5` for folders/albums, `10` for single files/streams).
5. Run `bun run typecheck`, `bun run lint`, test via `bun helpers/resolver_main.ts <site> "<url>"`, and run the headless mpv smoke test.

## Verification

```powershell
# TypeScript & unit/registry tests
bun run typecheck
bun run lint
bun test helpers/tests/

# Headless mpv smoke test (--keep-open=no --idle=no required; mpv.conf sets keep-open=yes)
mpv --config-dir="$env:APPDATA\mpv" --keep-open=no --idle=no --vo=null --ao=null --length=0.05 --msg-level=all=error "av://lavfi:color=c=black:s=16x16:d=0.05"

# Isolated Lua unit test (mpv's LuaJIT)
mpv --no-config --load-scripts=no --vo=null --ao=null --idle=no --keep-open=no --script="path\to\test.lua" "av://lavfi:color=c=black:s=16x16:d=0.05"

# Direct resolver / live links / JDownloader parity & coverage
bun helpers/resolver_main.ts <site> "<url>"
bun run test:links
bun helpers/jd_sync.ts --pull --check
bun helpers/jd_sync.ts --build-catalog
bun helpers/jd_sync.ts --audit-coverage
```
