# mpv helpers — TypeScript on Bun

All site resolvers, local proxies, chat bridge, thumbnail helper, and JDownloader sync tools run on **Bun** (`helpers/*.ts` and `script-opts/stream_info_helper.ts`) with zero build step.

```
scripts/resolvers.lua            unified on_load hook for all 15 site & folder resolvers -> bun helpers/resolver_main.ts
scripts/ppv-chat.lua             toggleable (C) right-side ppv.st live chat OSD overlay
helpers/resolver_main.ts         CLI dispatcher for all 14 site resolvers & proxy daemons
helpers/<site>_resolver.ts       one resolver per site (in-process Playwright for ppv & fileditch)
helpers/ppv_chat.ts              native WebSocket bridge for ppv.st chat
helpers/lib/deadline.ts          hard wall-clock ceiling (mpv subprocess has no timeout)
helpers/lib/http.ts              fetch wrapper, default UA, and CookieJar
helpers/lib/html.ts              HTML entity decoding
helpers/lib/playwright.ts        shared Playwright & local Chrome/Edge discovery
helpers/lib/cyberfile_proxy.ts   Bun.serve single-connection serializer proxy for Cyberfile (port 29481)
helpers/jd_sync.ts               sync JDownloader mirror facts into // JD-SYNC blocks
helpers/jd_sync_cron.ts          cron entry point (pull, apply, commit, report)
helpers/test_links.ts            live smoke-test runner for testing_links.txt
script-opts/stream_info_helper.ts thumbnail BGRA converter & URL opener for stream-info.lua
```

## Runtime policy

Lua hooks invoke `bun helpers/resolver_main.ts <site> <url>` directly (`MPV_BUN` overrides the `bun` executable name). No compilation step or Nuitka bundle is required.

## Type-check, lint & test

```powershell
bun run typecheck   # tsc --noEmit
bun run lint        # biome check
bun run test:links  # live check of testing_links.txt
```

## Upstream parity (JDownloader mirror)

The resolvers are ports of JDownloader plugins. Set `JD_MIRROR` to your local JDownloader mirror checkout (or pass `--mirror <path>`):

```powershell
bun helpers/jd_sync.ts --pull --check   # report drift, exit 1 when upstream moved
bun helpers/jd_sync.ts --pull --apply   # rewrite // JD-SYNC blocks
```

Cron (`mpv resolvers: JD mirror sync`) runs `bun helpers/jd_sync_cron.ts`:
- Auto-applied: Bunkr main/album/dead domains (`bunkr_resolver.ts`, `folder_resolver.ts`), Saint/turbo.cr domains (`turbocr_resolver.ts`), DoodStream domains (`dood_resolver.ts`), Pixeldrain host regex (`folder_resolver.ts`), AllDebrid API base (`alldebrid_resolver.ts`), and LuluStream domains (`lulustream_resolver.ts`).
- **Non-negotiable:** Pixeldrain playback always routes through `cdn.pixeldrain.eu.cc`.
