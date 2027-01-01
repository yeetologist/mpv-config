# mpv-config

Windows-focused mpv setup for streaming and playlists. Press **Ctrl+v** to paste a URL. Supported folders, albums, and AllDebrid magnets expand into playlists.

## Setup (Windows)

Install [mpv](https://mpv.io/), [Bun](https://bun.sh/), [yt-dlp](https://github.com/yt-dlp/yt-dlp), and [FFmpeg](https://ffmpeg.org/) on `PATH`. Back up any existing mpv config first.

For `bun run check`, also put `lua-language-server`, `selene`, and `stylua` on `PATH`. Run `bun run format:lua` to format Lua with syntax tree verification.

```powershell
git clone https://github.com/yeetologist/mpv-config.git "$env:APPDATA\mpv"
cd "$env:APPDATA\mpv"
bun install
bun run check
```

Copy [.env.example](.env.example) to `.env` for optional settings such as AllDebrid credentials. Some ppv.st and FileDitch links require Chrome or Edge and `bun add -g playwright-core`.

## Keybinds

| Key | Action |
|---|---|
| `Ctrl+p` | Open command palette |
| `Alt+q` | Choose stream quality |
| `Ctrl+i` / `Alt+i` | Show / toggle stream info |
| `e` / `r` | Previous / next playlist item |
| `C` | Toggle ppv.st chat |

[All bindings](input.conf) · [Playback settings](mpv.conf) · [Resolvers and JDownloader sync](helpers/README.md)
