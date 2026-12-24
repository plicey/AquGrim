# AquaStar – Agent Notes

Custom Electron 11 Flash (PPAPI) companion shell. Game-specific behavior lives in **plugins** (checkout stage; the AquGrim client is `plugins/grimlite-parity/`). Orphaned legacy companion data files on disk are left untouched.

Plugin authoring (full guide): [`docs/PLUGINS.md`](docs/PLUGINS.md). Architecture design: [`docs/design/plugin-architecture.md`](docs/design/plugin-architecture.md). Starter: `plugins/_template/`. Worked example: `plugins/example-companion/`. Smoke: `npm run smoke:plugins`.

## Commands

- `npm install` – install deps (Electron 11.5.0, electron-builder 22.14.x, nw-flash-trust, electron-localshortcut)
- `npm start` – run in dev
- `npm run dist` – package for current OS (`dist/`)
- `npm run dist-w` / `dist-l` / `dist-m` – Windows / Linux (AppImage + deb) / Mac (zip + dmg locally; CI builds zip only)
- `npm test` – run the dependency-free regression suite (domain, persistence, plugins, and window lifecycle)
- `npm run test:ci` – run tests followed by the local Windows packaging check
- `./build.sh` – **legacy local release script** for multi-arch Linux/Windows. Prefer GitHub Releases via tag (see below).
- **GitHub Release:** bump `version` in `package.json`, commit, then `git tag vX.Y.Z && git push origin vX.Y.Z` (matching the new version, e.g. current is `1.12.2`) — the Release workflow builds all platforms and attaches installers to the GitHub Release.

The test workflow runs `npm test` on pull requests and packages the Windows app separately.

## Critical constraints

- **Electron is pinned to `11.5.0`.** This is the last Electron release on Chromium 87, the final Chromium line that supports PPAPI Flash (removed in Chromium 88 / Electron 12+). Do not upgrade to Electron 12+ without a Flash alternative (e.g. Ruffle).
- **`asar: false` is required.** The PPAPI Flash plugin must exist as a real file on disk (`FlashPlayer/*.so`, `*.dll`, `*.plugin`). Electron passes the path directly to Chromium.
- **The app runs without `app.enableSandbox()`** in the main process because Electron needs filesystem access to locate the Flash plugin. Game/main windows use `sandbox: false` so PPAPI Flash loads; settings and plugin feature windows use `sandbox: true`.
- **Flash `webPreferences.plugins`:** `true` on game windows; **`false`** on settings and on a plugin's list-style feature windows (the platform's windows are in `res/windows/config.js`; a plugin defines its own, e.g. `plugins/grimlite-parity/windows.js`). Do not assume Flash is enabled on every window type.
- **One active plugin per process** (`activePluginId`); switching requires an app restart. `AQUASTAR_DISABLE_PLUGINS=1` or `"pluginSystem": false` is safe mode: only the bundled default plugin (the one whose manifest says `bundledDefault`) is activated. There is no legacy boot path and the platform has no built-in game.

## Architecture

| File | Purpose |
|------|---------|
| `main.js` | Entry point. Activates the selected plugin, creates main window, registers platform ad-block + plugin session rules, sets up menu |
| `res/platform/` | PluginHost, loader, manifest schema, session-rules applicator, namespaced store, menu registry |
| `plugins/_template/` | Starter plugin for third-party games |
| `res/flash.js` | Picks platform/arch-specific PPAPI binary from `FlashPlayer/` and registers it with `app.commandLine.appendSwitch` |
| `res/const.js` | Core app-wide constants (no game URLs: those live in plugins; exposes `customSwfUrl` for the platform SWF override) |
| `res/instances.js` | Window factory, screenshot capture, context menus; delegates did-finish-load to plugin navigation hooks when set |
| `res/keybindings.js` | Registers app keybinds; Settings IPC for `aquastar.json` |
| `res/windows/config.js` | `BrowserWindow` configs for the platform's own windows (settings, game, browser). Plugins define their feature windows themselves (`host.registerFeatureWindows`) |
| `res/windows/menu.js` | Builds the app/context menu; Useful Pages prefer plugin menu registry when present |
| `res/customSwf.js` | Local SWF override (neutral file `custom-game.swf`; legacy `aqlite_old.swf` is always accepted and `customSwfAliases` adds older names) |
| `res/platform/session-rules.js`, `platform-rules.js` | One webRequest listener per event, shared by platform rules (ad blocking) and plugin rules |
| `res/features/settings/`, `capture/`, `common/` | Platform settings UI, capture preload, shared focus stylesheet |

## Isolation rule

The platform (`main.js`, `res/`, shared tooling in `scripts/`) names no game. Anything specific to a game (URLs, windows, shortcuts, strings, kits, server lists, file names) lives in that game's plugin and reaches the platform only through the manifest and the Host API. `test/unit/platform-isolation.test.js` scans the platform for game names, so a leak fails the suite.

## Runtime behavior

- **Active plugin:** default `grimlite-parity` (the full AquGrim client; its manifest says `bundledDefault`). Change via Settings → Plugins (restart required) or `"activePluginId"` in `aquastar.json`.
- **Override:** Settings → Custom SWF File (stored as `custom-game.swf` in AppData), or drop a file there by hand. The legacy `aqlite_old.swf` name is always accepted too. Platform primary-game override; takes priority over `customUrl`. Restart required.
- **Custom URL override:** `"customUrl"` in `aquastar.json` / Settings. Ignored when a custom SWF is present.
- **Game origin:** the client declares a loopback origin (`res/platform/origin-proxy.js`); the plugin names the routes and how its URL maps onto them (`plugins/grimlite-parity/game-origin.js`), the platform only mirrors. The game window opens on `http://127.0.0.1:<port>/...` with upstream 3xx followed server-side, so page and SWF share one origin.
- **Custom keybindings / plugin flags:** `aquastar.json` in appData (Settings Alt+9). See `aquastar_testing.json`.
- **Local plugins:** `%AppData%/AquaStar/plugins/<id>/` when `enableLocalPlugins` is true; must be trusted in Settings (full Node/Electron trust after prompt).

## Important quirks

- Game SWFs are loaded through **`res/swf_wrapper.html`** with `wmode=direct` (GPU direct-to-screen). Set `"useDirectWmode": false` in `aquastar.json` to disable the wrapper.
- **Background throttling is disabled** via Chromium flags in `res/flash.js` and `backgroundThrottling: false` on game/main windows.
- **Reload + clear cache** (CmdOrCtrl+Shift+F5) uses `globalShortcut` because Flash PPAPI consumes keyboard events before `before-input-event`.
- **User-Agent** for game and launcher hosts is a client plugin policy (`plugins/grimlite-parity/game-origin.js`), applied through the plugin's session rules; the platform only passes the browser's own UA to rules as `ctx.defaultUserAgent`.
- **Ad blocking** blocks known ad domains only. It is a platform-owned session rule (`res/platform/platform-rules.js`). All session rules, platform and plugin, go through `res/platform/session-rules.js`, which registers one listener per webRequest event, because Electron keeps only one and a second registration silently replaces the first.

## Testing checklist

Automated: `npm test` and `npm run smoke:plugins`.

**Manual PPAPI / UI:** follow and tick boxes in [`docs/FLASH_CHECKLIST.md`](docs/FLASH_CHECKLIST.md) (Example, client windows, language, local plugins, pack).

## Build artifacts

- `dist/` – electron-builder output (gitignored)
- `work/` – `build.sh` temp folder (gitignored)
- `releases/` – `build.sh` final artifacts (gitignored)
- `AquaStar Screenshots/` – runtime screenshots (gitignored)

## Agent skills

### Issue tracker

GitHub Issues (plicey/AquGrim) tracked via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles with default names (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
