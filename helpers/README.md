# mpv helpers — TypeScript on Bun

All site resolvers, local proxies, chat bridge, thumbnail helper, and JDownloader sync tools run on **Bun** (`helpers/*.ts` and `script-opts/stream_info_helper.ts`) with zero build step.

```
scripts/resolvers.lua            unified on_load hook (15 built-ins + O(1) JD registry & dynamic AllDebrid cache)
script-modules/jd_registry.lua   auto-generated O(1) Lua HOST_MAP / FOLDER_HOST_MAP / BROAD_PATH_GUARDS
scripts/ppv-chat.lua             toggleable (C) right-side ppv.st live chat OSD overlay
helpers/resolver_main.ts         CLI dispatcher: `jd <HosterId>` / `jd-crawl <DecrypterId>` & proxy daemons
helpers/engines/*.ts             shared JD family & Java-spec engines (XFS, KVS, YetiShare, PornEmbed, AdLinkFly, etc.)
helpers/plugins/{hosters,decrypters}/*.ts  every hand-written plugin: JD ports plus the built-ins resolvers.lua calls by id
                                 (Bunkr, GofileIo, CyberfileSu, PpvSt, TimStreams, BuiltinFolder, AllDebridCom, …)
helpers/generated/*.json         JD catalog, exclusions manifest, target list, and validated Java-extracted specs
helpers/jd_catalog_builder.ts    builds jd_catalog.json, jd_plugin_specs.json, and script-modules/jd_registry.lua
helpers/tests/*.test.ts          Bun unit, fixture, regex-validity, and registry integrity tests
helpers/ppv_chat.ts              native WebSocket bridge for ppv.st chat
helpers/lib/deadline.ts          hard wall-clock ceiling (mpv subprocess has no timeout)
helpers/lib/http.ts              fetch wrapper, default UA, and CookieJar
helpers/lib/html.ts              HTML entity decoding
helpers/lib/playwright.ts        shared Playwright & local Chrome/Edge discovery
helpers/lib/cyberfile_proxy.ts   Bun.serve single-connection serializer proxy for Cyberfile (port 29481)
helpers/jd_sync.ts               sync JDownloader mirror facts into exported plugin constants
helpers/jd_sync_cron.ts          cron entry point (pull, apply, commit, report)
helpers/test_links.ts            live smoke-test runner for testing_links.txt
script-opts/stream_info_helper.ts thumbnail BGRA converter & URL opener for stream-info.lua
```

## Runtime policy

Lua hooks invoke `bun helpers/resolver_main.ts jd <HosterId> <url>` directly (`MPV_BUN` overrides the `bun` executable name). No compilation step or Nuitka bundle is required.

## Type-check, lint & test

```powershell
bun run check       # required before every commit
bun run typecheck   # tsc --noEmit
bun run lint        # biome check
bun run test:links  # live check of testing_links.txt
```

## Upstream parity (JDownloader mirror)

The resolvers are ports of JDownloader plugins. Set `JD_MIRROR` to your local JDownloader mirror checkout (or pass `--mirror <path>`):

```powershell
bun helpers/jd_sync.ts --mpv . --pull --check   # report drift, exit 1 when upstream moved
bun helpers/jd_sync.ts --mpv . --pull --apply   # rewrite exported plugin constants
```

Cron (`mpv resolvers: JD mirror sync`) runs `bun helpers/jd_sync_cron.ts`:
- Auto-applied: Bunkr main/album/dead domains (`Bunkr.ts`, `BuiltinFolder.ts`), Saint/turbo.cr domains (`SaintTo.ts`), DoodStream domains (`DoodstreamCom.ts`), Pixeldrain host regex (`BuiltinFolder.ts`), AllDebrid API base (`AllDebridCom.ts`), and LuluStream domains (`LulustreamCom.ts`).
- **Non-negotiable:** Pixeldrain playback always routes through `cdn.pixeldrain.eu.cc`.
