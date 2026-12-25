# AquGrim – Agent Notes

Single integrated **Electron 45.2.1** desktop client for AdventureQuest Worlds. Game content runs
in the bundled **Mugetsu Web** engine (a custom WebAssembly build of Ruffle); there is **no PPAPI**
plugin. Game-specific behavior lives in `src/client/` and is wired into the generic shell through
the internal composition root `src/app/index.js`. There is one boot path and no plugin selector.
Orphaned legacy data files on disk are left untouched.

## Commands

- `npm install` – install deps (Electron `45.2.1`, electron-builder, electron-localshortcut, ws, yauzl, eslint, prettier)
- `npm start` – run in dev
- `npm test` – dependency-free regression suite (run through `scripts/run-tests-safe.js`; no Electron window)
- `npm run lint` – ESLint over `main.js res scripts src test` (`--ext .js,.cjs`)
- `npm run format:check` / `npm run format` – Prettier over `package.json .github .eslintrc.cjs .prettierrc.json test src`
- `npm run smoke:client` – `node scripts/smoke-client.js`; verifies client assets and fixture round-trips
- `npm run test:ci` – `npm test && npm run smoke:client && npm run pack`
- `npm run pack` / `npm run dist` – unpacked app / installer for current OS (`dist/`)
- `npm run dist-w` / `dist-l` / `dist-m` / `dist-wl` – Windows / Linux / Mac / Windows+Linux
- `STAGE_ONLY=1 bash scripts/build-arch.sh <linux|win> <x64|ia32|armv7l>` – stage a runtime tree in `work-<platform>-<arch>` and run `scripts/verify-staging.js`
- `node scripts/verify-staging.js [dir]` – assert runtime entries and required app/client files exist
- `./build.sh` – **legacy local multi-arch release script** (Linux/Windows). Prefer GitHub Releases from a tag.
- Rebuild the engine with `bash scripts/build-mugetsu-web.sh` (see `docs/mugetsu-web.md`).
- Locale tooling: `node scripts/make-locale-templates.js` regenerates templates from `res/po` and `src/client/locales`; `npm run loc` counts locale entries.
- **GitHub Release:** bump `version` in `package.json`, commit, then `git tag vX.Y.Z && git push origin vX.Y.Z`. The release workflow builds all platforms and attaches installers.

CI: `.github/workflows/test.yml` runs `format:check`, `lint`, `npm test`, `npm run smoke:client`, and stages linux/win to run the staging verifier, plus a Windows `npm run pack` runtime assertion. `build.yml` and `release.yml` call `scripts/build-arch.sh`, which stages and verifies before electron-builder runs.

## Critical constraints

- **Electron is pinned to `45.2.1`.** The bundled Mugetsu Web/Ruffle WASM engine and release
  staging are tested against this version. Do not bump it casually.
- **Runtime is Ruffle/Mugetsu Web, no PPAPI plugin.** `res/ruffle/engine.json` identifies the
  pinned Mugetsu Web build (source commits, version, SHA-256 of each shipped engine file). A pinned
  engine takes precedence over downloaded stock Ruffle builds and disables stock auto-updates;
  engine updates ship with AquGrim. Keep `res/ruffle/LICENSE_MUGETSU` and the Ruffle license files.
- **`asar: false` is required.** The staged app, `res/ruffle` engine assets, SWF bridge and
  `FlashPlayer/` assets must exist as real files on disk.
- **Do not enable the Electron-wide sandbox** (`app.enableSandbox()` remains commented out in
  `main.js`). Game/main windows use `sandbox: false` so their wrapper and capture preload work;
  settings and client feature windows use `sandbox: true`, `contextIsolation: true`,
  `nodeIntegration: false`, `webviewTag: false`, `plugins: false`, and a sandbox-safe preload that
  only requires `electron`. Browser windows keep `plugins: true`.
- **Product identity and packaging:** keep package `name` `aquagrim`, `productName` `AquGrim`, and
  `build.appId` `aquastar`; keep release artifact naming (`AquGrim-${version}-${arch}.${ext}` plus
  the legacy `AquaStar-*` Windows portable/installer names in workflows) and conservative
  `FlashPlayer/` staging in `scripts/build-arch.sh`.
- **Compatibility identifiers are intentional:**
  - IPC channel prefix `plugin:grimlite-parity:<channel>` (resolved in `res/platform/app-context.js`)
  - client store files `aquagrim.grimlite-parity.<namespace>.json`
  - legacy settings fallback `plugins["grimlite-parity"]` in `aquagrim.json` (top-level wins; flat
    saves preserve unknown keys and the old block; removed selection flags are ignored)
  - legacy custom SWF alias `aqlite_old.swf` alongside `custom-game.swf`
  - client feature window IDs `grimlite-parity-*`
  - legacy `AquaStar` AppData folder migration and legacy `aquagrim.json` locations
  - old `activePluginId` / plugin flags / AQW-only setting keys are ignored on read without error

## Architecture

| Path | Purpose |
|------|---------|
| `main.js` | Entry: stdio, legacy data migration, single-instance lock, performance switches, permission policy, session rules, Ruffle auto-update check, boot via `src/app`, create primary game window |
| `src/app/index.js` | Internal composition root: builds the app context around the client's identity/bridge callbacks, calls `client.register(context)`, publishes runtime state. Only production module allowed to require `src/client/` |
| `src/client/main.js` | Client registration: starts loopback game origin, sets primary game (bridge SWF), registers windows/menus/keybinds, packet tools, bot runtime, chrome strip, page agent, locales, tray, packet steering declaration |
| `src/client/game-origin.js`, `packets.js`, `ruffle.js` | Client-owned routes/UA policy/bridge SWF, packet-steering declaration, Ruffle socket server list |
| `src/client/bridge.js`, `bridge-callbacks.js`, `loader-surface.js`, `game-calls.js`, `bridge/AquaBridge.as` | Same-origin game bridge callbacks, loader-name compatibility, in-page game access; AS3 source builds to `src/client/assets/aqua-bridge.swf` |
| `src/client/windows.js`, `menus.js`, `keybinds.js`, `locales/` | Client feature window definitions, menu contributions, keybind defaults/actions, locale catalog |
| `src/client/features/`, `src/client/bot/` | Feature windows (Bot Manager, packets, auto-attack/chrome, Maid, bank, sets, cosmetics, loaders, travel, drops, options, hotkeys, notepad, eyedropper, about, devtest, logs) and bot engine |
| `res/platform/` | Internal app context/runtime, bridge channel, origin proxy, session rules, packet layer/tap/body service, settings merge, namespaced stores, keybind dispatcher, platform ad rules, browser preload |
| `res/const.js` | App paths, settings file locations/candidates, platform keybind/option defaults, Ruffle paths/wrappers, custom SWF lookup |
| `res/flash.js` | Appends Chromium performance/backgrounding switches to `app.commandLine` (historical name) |
| `res/instances.js`, `res/windows/` | Window factory, window configs, per-window menus, feature-window controller, game chrome geometry, platform settings window |
| `res/keybindings.js` | Settings IPC and save/merge (`aquagrim.json`), keybind registration, Ruffle/custom-SWF IPC |
| `res/customSwf.js`, `res/instance-session.js`, `res/ruffleUpdate.js` | Custom SWF lookup, extra-instance data isolation/migration, stock Ruffle updater |
| `res/ruffle/` | Bundled Mugetsu Web engine (`ruffle.js`, WASM, `engine.json`, licenses) |
| `res/socketProxy.js`, `res/socketRelay.js`, `res/game-timing.js`, `res/game_chrome.js`, `res/swf_wrapper.html`, `res/ruffle_wrapper.html` | Loopback socket relay/origin policy, frame-pacing fallback, in-game strip, wrapper pages |
| `res/locale.js`, `res/po/` | Platform locale loader/merge and catalogs (`en-US`, `pt-BR`) |
| `scripts/build-arch.sh`, `scripts/verify-staging.js`, `scripts/smoke-client.js`, `scripts/smoke-keyboard.cjs`, `scripts/count-loc.js`, `scripts/make-locale-templates.js`, `scripts/run-tests-safe.js` | Staging/verifier, smoke checks, locale tools, test runner |
| `scripts/build-mugetsu-web.sh`, `scripts/mugetsu/web-port.patch`, `scripts/install-mugetsu-web.js` | Reproducible Mugetsu Web engine build |

## Isolation rule

The generic shell (`main.js`, `res/`, and shared scripts in `scripts/`) must name no game and may
not import the client module; only `src/app/index.js` imports `src/client/`. Game-specific facts
(URLs, routes, bridge callback names, menus, keybinds, window definitions, locales) live in
`src/client/`. `test/unit/platform-isolation.test.js` scans the shell for game names and direct
client imports, and checks removed plugin machinery stays absent.

## Runtime behavior

- **Boot:** `main.js ready` -> `activateApp()` sets runtime dependencies and calls `appRoot.boot()`.
  The client starts the loopback origin (`res/platform/origin-proxy.js`), registers itself and its
  primary game (the bridge SWF URL from `src/client/game-origin.js`). `createWindow()` then builds
  the packet layer from the client's steering declaration, applies session rules, starts the socket
  proxy, and opens the primary window. Without a primary URL a dialog reports startup failure.
- **Loopback origin:** the game, loader, bridge SWF and wrapper pages share `http://127.0.0.1:<port>`;
  the port is persisted in `<appData>/game-origin-port` so Ruffle index/origin storage survives
  restarts. `src/client/game-origin.js` maps `/game/...`, `/proxy/content/...`, `/proxy/account/...`,
  `/gamefiles/...` and `/api/...` to upstream hosts and serves `/game/aqua-bridge.swf` locally.
- **Overrides:** primary URL precedence is local SWF file (`custom-game.swf`, legacy
  `aqlite_old.swf`, appData then working directory) > `customUrl` > default bridge game. Restart
  required for custom SWF/URL changes.
- **Settings/keybinds:** `aquagrim.json` lives at `<appData>/AquGrim/aquagrim.json`; legacy
  `<appData>/aquagrim.json` and `<cwd>/aquagrim.json` stay readable. `res/platform/settings-merge.js`
  merges platform defaults -> client defaults -> top level -> legacy nested client slice; saves write
  flat top-level keys and preserve unknown keys. Removed plugin flags are ignored and never written.
  Platform-reserved keybind ids (from `res/platform/keybind-dispatcher.js`) win over client bindings
  and are always shown in Settings along with client defaults/bindings.
- **Packet steering:** automatic at startup (no Settings toggle). Client declares URL patterns and
  header/row field names (`sIP`, `iPort`, policy domain, allowed hosts); platform rewrites the
  response body through a local body service and routes game TCP through the loopback WebSocket/TCP
  relay. `host.packets.on('frame')` reads the single tap; `host.packets.send({direction,text})` writes
  through the relay and throws when no relay exists. Only one webRequest listener per event exists
  (`res/platform/session-rules.js`), shared by platform ad-block and client/packet rules.
- **Stores/files:** client namespaced stores are `aquagrim.grimlite-parity.<ns>.json` in the app data
  dir (`options`, `hotkeys`, `botManager`, `bots`, `sets`, `spammer`, `auto-attack`). Other client
  paths: `Bots/`, `Sets/`, `Spammer/`, `Config/autoload.json`, `hotkeys.json` (legacy Hotkeys
  import), `ClientConfig.cfg`, `game-origin-port`. Extra instances (`--aquastar-instance`) run from
  a temp profile seeded from the persistent one; legacy `AquaStar` folder/files are migrated once
  (`AquaStar/` -> `AquGrim/`, `aquastar*` files -> `aquagrim*`).
- **Locales:** platform catalogs in `res/po` (`en-US`, `pt-BR`); client catalog in
  `src/client/locales/en-US.js` merges into platform strings at runtime (`src/client/main.js` after
  boot) with `en-US` fallback for missing `pt-BR` client strings. Platform-only `platformMessages`
  namespace is protected. `make-locale-templates.js` writes templates next to each catalog and
  `locale-templates.test.js` fails on drift.

## Important quirks

- Game SWFs are wrapped through **`res/ruffle_wrapper.html`** (pinned Mugetsu/Ruffle player) with
  `preferredRenderer: 'wgpu-webgl'`, `backgroundExecutionMode: 'mainThread'`, `allowScriptAccess: true`
  and `socketProxy` entries built from the game's server list/fallback hosts. The old
  `res/swf_wrapper.html`/`useDirectWmode` code remains for compatibility; `renderMode` is forced to
  `ruffle` and legacy values migrate once.
- **Background throttling is disabled** via Chromium switches in `res/flash.js`, `backgroundThrottling:
  false` on game/main windows, and Ruffle's main-thread background execution; `res/game-timing.js`
  falls back to timer ticks if the compositor stalls animation callbacks.
- **Reload + clear cache** (CmdOrCtrl+Shift+F5) registers through `globalShortcut` (or local shortcut
  on Wayland) rather than the focused-window shortcut path.
- **User-Agent** policy for mirrored game hosts is client-owned (`src/client/game-origin.js`);
  the platform only passes the browser's own UA to rules as `ctx.defaultUserAgent`. Ad blocking
  remains a platform session rule (`res/platform/platform-rules.js`).
- **Bridge calls** use `host.bridge` (`attach`/`call`), while normal feature code consumes
  `src/client/bridge.js`'s game access; `loader-surface.js` maps reference-loader names onto stock
  game paths where the stock game lacks those members.
- Sandboxed feature preloads communicate through `plugin:grimlite-parity:<channel>` IPC names and
  `window.aquastar*` bridges (kept for compatibility).

## Testing checklist

Automated: `npm test`, `npm run lint`, `npm run format:check`, `npm run smoke:client`, staging
verifier (`STAGE_ONLY=1 bash scripts/build-arch.sh linux x64` and `win x64`), and
`AQUASTAR_ASSERT_PACK=1 npm test` after `npm run pack` where available.

**Manual Ruffle/UI:** follow and tick boxes in [`docs/FLASH_CHECKLIST.md`](docs/FLASH_CHECKLIST.md)
(boot, settings save/restart, custom SWF/URL precedence, packet steering, keybind visibility and
reserved keys, client windows, language/menus, Ruffle/Mugetsu engine update, packaging).

## Build artifacts

- `dist/` – electron-builder output (gitignored)
- `work/` / `work-<platform>-<arch>/` – staging and Mugetsu build temp (gitignored)
- `releases/` – `build.sh` final artifacts (gitignored)

## Agent skills

### Issue tracker

GitHub Issues (`plicey/AquGrim`) tracked via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles with default names (`needs-triage`, `needs-info`, `ready-for-agent`,
`ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
