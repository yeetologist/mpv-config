# mpv-config

Windows-focused `mpv` configuration with custom TypeScript (Bun) stream/hoster resolvers, folder/album playlist expansion, a toggleable `ppv.st` live chat OSD overlay, and a curated UI/HUD script stack.

## Highlights

- **Zero-build TypeScript/Bun resolvers:** 14 site resolvers, local HTTP/HLS proxies, and a WebSocket chat bridge running directly on Bun (`~20ms` cold start, no Python or Go required).
- **Folder & album expansion:** Paste an album, folder, or magnet URL into `mpv` and it automatically expands into a playable `.m3u8` playlist (including AES-128 Mega decryption via `node:crypto` and `cdn.pixeldrain.eu.cc` routing for Pixeldrain).
- **Live `ppv.st` chat overlay:** Press **`C`** while watching a `ppv.st` stream to toggle a right-side semi-transparent ASS chat panel (colored usernames, `[ADMIN]`/`[MOD]`/`[VIP]` badges, pinned message, viewer count, lazy WebSocket connect/disconnect).
- **Rich HUD & navigation:** `stream-info` metadata HUD with thumbnails, `command_palette`, `quality-menu`, `thumbfast`, `SimpleHistory`, `SmartCopyPaste`, `sponsorblock_minimal`, and `profile_cycle`.

## Supported Hosters & Live Streams

| Category | Sites | Notes |
|---|---|---|
| **Live Streams** | `ppv.st` (+ mirrors, `taifood-blog.asia`), `tim-streams.com` (`timst.top`, `timst.cfd`) | Local `Bun.serve` HLS proxies strip fake headers / decode pixel-packed PNG segments. `ppv.st` includes toggleable live chat (`C`). |
| **File Hosters** | Bunkr, Cyberdrop, Cyberfile, DoodStream, FileDitch, Filester, Gofile, LuluStream, Mydaddy / HQPorner, Turbo.cr / Saint, Pixeldrain | Cyberfile routes through a loopback single-connection serializer proxy (`127.0.0.1:29481`) to prevent seek HTTP 429s. Pixeldrain routes through `cdn.pixeldrain.eu.cc`. |
| **Folders & Albums** | Bunkr albums, Cyberfile folders, FileDitch albums, Filester folders, Gofile folders, Mega folders, Pixeldrain lists/filesystems, Turbo.cr albums, AllDebrid magnets | Expands into an auto-pruned `.m3u8` playlist; compressed archives are skipped automatically. |
| **Debrid** | AllDebrid (`v4.1`) | Supports `ALLDEBRID_API_KEY`, `ALLDEBRID_KEY_FILE`, or `alldebrid_key.txt` in the `mpv` directory, plus optional local WebDAV drive preference. |

See [helpers/README.md](helpers/README.md) for architecture details and JDownloader mirror sync (`jd_sync.ts`).

## Keybinds

| Key | Action |
|---|---|
| `C` (`Shift+c`) | Toggle `ppv.st` live chat OSD overlay |
| `Ctrl+i` / `Alt+i` | Show / toggle rich stream info HUD |
| `B` / `Ctrl+b` | Open current stream URL in default browser |
| `Ctrl+p` | Open Command Palette (`F1` Bindings, `F8` Playlist, `F9` Tracks) |
| `Alt+q` | Stream quality menu |
| `Alt+p` | Cycle profiles (low-power toggle) |
| `i` / `I` | Show / toggle mpv playback stats |
| `o` / `O` | Cycle OSD level / OSC visibility |
| `f` / `Esc` | Toggle fullscreen |
| `e` / `r` | Previous / next playlist item |
| `w` / `W` | Show playlist / shuffle playlist |
| `F11` | Open mpv interactive console |

Full bindings are in [input.conf](input.conf).

## Prerequisites

- **[mpv](https://mpv.io/)** (tested on Windows `mpv-git`)
- **[Bun](https://bun.sh/)** on `PATH` (used by all `helpers/*.ts` and `script-opts/stream_info_helper.ts`)
- **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** & **ffmpeg** on `PATH` (for YouTube/general sites and `stream-info` thumbnails)
- **Optional — `playwright-core` + Chrome/Edge:** Only needed for `ppv.st` embeds and FileDitch's WASM challenge (`bun add -g playwright-core`).

## Setup (Windows)

```powershell
# 1. Clone into your mpv config directory
git clone https://github.com/yeetologist/mpv-config.git "$env:APPDATA\mpv"
cd "$env:APPDATA\mpv"

# 2. Install TypeScript type definitions (optional, for typecheck/lint)
bun install

# 3. Verify
bun run typecheck
bun run lint
```

### Optional `.env` & Local Files (gitignored)

Copy [.env.example](.env.example) to `.env` in your `mpv` directory and uncomment what you need — all Bun helpers load it automatically regardless of `mpv`'s working directory (OS/CLI env vars override `.env`).

| Name | Purpose |
|---|---|
| `ALLDEBRID_API_KEY` / `ALLDEBRID_KEY_FILE` / `alldebrid_key.txt` | AllDebrid API key |
| `ALLDEBRID_WEBDAV_DRIVES` | Comma-separated local WebDAV roots (e.g. `W:\,X:\`) |
| `ALLDEBRID_VFS_CACHE_DIR` | Optional rclone VFS cache root for magnet lookup |
| `JD_MIRROR` | Path to local JDownloader mirror checkout for `helpers/jd_sync.ts` |
| `PLAYWRIGHT_CORE_PATH` / `MPV_BROWSER_PATH` | Override Playwright or Chrome/Edge binary discovery |
| `MPV_BUN` *(OS env)* | Override `bun` executable path for Lua hooks |
| `passwords.txt` | Local password list for protected Gofile / Filester / Cyberfile links |
| `cookies.txt` | Optional Netscape cookies file for `yt-dlp` (uncomment in `mpv.conf`) |

## Repository Layout

```text
mpv.conf                     Video/audio/subtitle/screenshot settings & profiles
input.conf                   Keybindings
scripts/                     Lua scripts & on_load site resolver hooks
script-opts/                 Per-script configs & stream_info_helper.ts
script-modules/              Shared Lua modules (extended-menu)
helpers/                     Bun/TypeScript resolvers, chat bridge, proxies & jd_sync
helpers/lib/                 Shared deadline, HTTP/CookieJar, HTML, Playwright & proxy libs
```
