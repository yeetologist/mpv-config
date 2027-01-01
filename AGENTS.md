# mpv-config

Before every commit, run **`bun run check`** and inspect `git status`. Fix failures first. This repo is public. Never commit personal paths, credentials, cookies, passwords, tokens, or `testing_links.txt`.

## Source rules

- No TypeScript or Lua comments, including directives and sync markers. JDownloader sync targets exported constants by name.
- Use strict TypeScript on Bun with Biome. No build step, Python, or Go.
- Decode JSON through `helpers/lib/schema.ts` and validate it before use.
- Read settings through `helpers/lib/env.ts`. Document new variables in `.env.example`.
- Define global bindings once in `input.conf`. Leave Lua defaults unbound (`nil`) and expose `script-binding` or `script-message` targets.
- Before requiring shared Lua modules, prepend their path.
- Always route Pixeldrain playback through `cdn.pixeldrain.eu.cc`. For protected links, return `{ error: "...", password_required: true }` for the Lua password prompt.

```lua
package.path = mp.command_native({"expand-path", "~~/script-modules/?.lua"}) .. ";" .. package.path
```

## Resolvers

1. Run `yt-dlp --simulate "<url>"` first. Use mpv’s built-in hook when it works.
2. Add custom sites in `helpers/resolvers/<site>.ts` using `helpers/lib/http.ts`. All network and browser resolvers must use `helpers/lib/deadline.ts`.
3. Register lazy imports in `helpers/resolver_main.ts`. Invoke it from Lua with `os.getenv("MPV_BUN") or "bun"`.
4. Keep routing in `scripts/resolvers.lua`. Parse the host once and use O(1) domain lookups. Use priority 5 for playlists and magnets, 10 for files and streams.
5. Test with `bun helpers/resolver_main.ts <site> "<url>"`.


## Verification

Run `bun run check` before committing. Use `--quick` for static checks or `--comments-only` for TypeScript and Lua comments.

Add `--jd` for a local `JD_MIRROR` audit, `--live` for private links in `testing_links.txt` (one URL per line), or `--all` for both. Live output can expose URLs. Use `--keep-going` to continue after failures.
