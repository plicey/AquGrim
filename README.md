# AquGrim

![AquGrimLogo](Icon/Icon_1024.png)

AquGrim is a single desktop client for **AdventureQuest Worlds (AQW)** built on **Electron 45.2.1**.
The game runs in a bundled **Mugetsu Web** engine (a custom WebAssembly build of Ruffle); there is
no PPAPI plugin and no native Flash install to manage. The client, game bridge, bot engine, packet
tools and menus all live in this repository and ship as one application.

## Features

- **Game bridge:** the game and its loader boot through a loopback origin (`AquaBridge.swf`), giving
  the client same-origin access to the stock game without a modified loader SWF.
- **Botting:** Bot Manager with its eleven-tab `.gbot` editor, per-game-window bot engine, Auto
  Attack skill sets/rotation, Maid party assistant, and the in-game chrome strip.
- **Packet tools:** Sniffer, Spammer and Tamperer backed by a local WebSocket-to-TCP relay and
  automatic packet steering.
- **Quality-of-life windows:** Options, Hotkeys, Bank, Equipment Sets, Cosmetics, Loaders/grabbers,
  Fast travels with map bypasser, Drop UI, Debug Log, Notepad, Eye Dropper, About and Dev Test.
- **Settings:** General options, language, custom SWF/URL overrides, Ruffle/Mugetsu engine status,
  and rebindable keybinds (Alt+9).
- **Multiple instances:** **AquGrim → Open Another Instance** starts an isolated session seeded from
  the main data directory.

## Download

Download the build for your platform from
[GitHub Releases](https://github.com/plicey/AquGrim/releases): Windows installer/portable, Linux
AppImage/deb, and macOS zip/dmg.

## Requirements and development

- Node.js and npm
- Electron `45.2.1` (installed by `npm install`)

```bash
npm install
npm start
```

Checks:

```bash
npm test                # regression suite (no Electron window required)
npm run lint            # ESLint over main.js, res, scripts, src and test
npm run format:check    # Prettier check over package/CI/test/src
npm run smoke:client    # asset and fixture smoke without Electron
```

Packaging:

```bash
npm run pack            # unpacked app for the current OS into dist/
npm run dist            # installer/package for the current OS
npm run dist-l          # Linux
npm run dist-w          # Windows
npm run dist-m          # macOS
```

Staging and release checks:

```bash
node scripts/verify-staging.js
STAGE_ONLY=1 bash scripts/build-arch.sh linux x64
STAGE_ONLY=1 bash scripts/build-arch.sh win x64
```

`scripts/build-arch.sh` stages the app-owned runtime (`main.js`, `package.json`, `res/`, `src/`,
`Icon/`, `scripts/`, `node_modules/`) plus the matching `FlashPlayer/` asset, then runs
`scripts/verify-staging.js` before packaging. `AQUASTAR_ASSERT_PACK=1 npm test` asserts the packed
output contains the same required runtime files.

`./build.sh` is the legacy multi-arch local release script. Releases are normally built by the
GitHub Release workflow from a version tag (`vX.Y.Z` matching `package.json`).

The bundled Mugetsu Web engine can be rebuilt with `bash scripts/build-mugetsu-web.sh`; see
[`docs/mugetsu-web.md`](docs/mugetsu-web.md) for prerequisites and validation limits. Locale
catalogues live in `res/po/` (platform) and `src/client/locales/` (client); regenerate templates
with `node scripts/make-locale-templates.js` and count entries with `npm run loc`.

## Settings, overrides and data paths

Mutable data lives in the app data directory (`app.getPath('appData')/AquGrim`):

- Windows: `%AppData%\AquGrim`
- Linux: `~/.config/AquGrim`
- macOS: `~/Library/Application Support/AquGrim`

An existing `AquaStar` data folder is moved to `AquGrim` on first start, and the old folder name
is kept as a compatibility identifier. Orphaned data files from removed older features are left
untouched on disk.

Key files in the data directory:

- `aquagrim.json` — settings (language, custom URL, quality, Ruffle options, keybinds and app
  options). Saves write flat top-level keys and preserve unknown keys; values that older builds
  stored under `plugins["grimlite-parity"]` are read as a fallback when the top-level key is absent.
  Legacy `%AppData%/aquagrim.json` and portable `aquagrim.json` next to the app remain readable.
- `aquagrim.grimlite-parity.<namespace>.json` — client state (`options`, `hotkeys`, `botManager`,
  `bots`, `sets`, `spammer`, `auto-attack`, and related namespaces). The legacy file names are kept
  so existing settings survive upgrades.
- `Bots/`, `Sets/`, `Spammer/`, `Config/` — user files for `.gbot` bots, `.gset` sets, spammer XML
  files and Maid `Config/autoload.json`.
- `hotkeys.json` — reference Hotkeys file imported only when the hotkeys store is empty; the live
  Hotkeys window state is `aquagrim.grimlite-parity.hotkeys.json`.
- `ClientConfig.cfg` — read-only legacy Auto Attack skill presets.
- `custom-game.swf` (or the legacy `aqlite_old.swf` alias) — local SWF override.
- `game-origin-port` — persisted loopback origin port, so browser saves keep the same origin across
  restarts.
- `ruffle-current/`, `ruffle-next/` — stock Ruffle download/update bookkeeping (the pinned bundled
  Mugetsu Web engine takes precedence while `res/ruffle/engine.json` is present).

### Custom SWF and custom URL precedence

Primary game URL resolution is:

1. **Local SWF file** — Settings → General → Local SWF File (`custom-game.swf`; legacy
   `aqlite_old.swf` is accepted unconditionally; files next to the app are also checked for
   portable installs). Restart required.
2. **Custom game URL** — `customUrl` in `aquagrim.json` / Settings → General. Restart required.
3. **Default client game** — the AquGrim bridge on the loopback origin.

A local SWF file wins over custom URL and default game.

### Packet steering

Packet steering starts automatically with the app: the client declares how to rewrite the game's
login/server-list responses to point at the loopback relay, and the relay opens the WebSocket
tunnels Ruffle uses for game TCP connections. There is no separate opt-in setting. The Sniffer,
Spammer and Tamperer share the same tap/send path; the Spammer and Tamperer report when there is
no live relay to write through.

### Ruffle and Mugetsu Web

The bundled engine is Mugetsu Web `1.6.0-aqugrim.2` (based on Ruffle `fda41800`, sequential WASM)
with its source commits and file checksums recorded in `res/ruffle/engine.json`. Game quality
defaults to low and can be changed in Settings; adaptive resolution is optional. While the
bundled engine is pinned, stock Ruffle auto-updates are disabled and Settings displays the engine
version and bundled fallback; engine updates ship with a new AquGrim build. The Ruffle wrapper
also loads `res/game-timing.js` to recover frame pacing when a compositor stalls animation
callbacks.

## Compatibility identifiers

The integrated app keeps these existing identifiers so upgrades and external files keep working:

- IPC channels: `plugin:grimlite-parity:<channel>` (used by sandboxed client feature preloads)
- Client store filenames: `aquagrim.grimlite-parity.<namespace>.json`
- Settings fallback slice: `plugins["grimlite-parity"]` in `aquagrim.json`
- Legacy custom SWF alias: `aqlite_old.swf`
- Client feature window IDs: `grimlite-parity-*`
- Legacy data folder/name migration: `AquaStar` → `AquGrim`
- Package metadata: `name` `aquagrim`, `productName` `AquGrim`, `build.appId` `aquastar`

## Keybinds and menus

Default app shortcuts: Alt+9 Settings, F9 About, F11 Fullscreen, F1/Alt+H/Ctrl+H Help,
Ctrl+F5/Ctrl+R Reload, Ctrl+Shift+F5 Reload and clear cache, Alt+B Back, Alt+F Forward. The
Settings Keybinds tab shows platform-reserved shortcuts plus client actions; platform-reserved
ids always win over a client binding. The Hotkeys window binds single keys for its own action
list, refuses keys already held by the app/client, and supports focus-scoped or app-wide
(minimize to tray) bindings.

Menus are built per window: the top-level AquGrim menu (Settings, Help, About, Open Another
Instance), plus the client menus Bot, Packets, Options, Maid, About, and Client (Fast travels,
Loaders/grabbers, Hotkeys, Cosmetics, Sets, Bank, Eye Dropper, Logs, Notepad, Swf Dev Test and
Drop Ui). Game windows also carry a chrome strip with Start Bot, Auto Attack, pad/cell pickers,
refresh and Bank. Hide/show the strip and menu bar together with the launcher-skin action.

## Localization

Platform strings are in `res/po/` (`en-US`, `pt-BR`); client strings are in `src/client/locales/`.
The client catalogue merges into the platform one at runtime, with `en-US` fallback for missing
`pt-BR` client strings. Changing language in Settings requires a restart.

## Troubleshooting

- **Stuck at 0% / blank game:** check the terminal log for the loopback origin and bridge messages;
  remove a broken custom SWF override if one is active, and confirm `src/client/assets/aqua-bridge.swf`
  exists in the installed app.
- **Keybinds do not work:** most shortcuts only fire while the game window is focused; Alt+B/Alt+F
  also work in browser windows. Check Settings → Keybinds and the Hotkeys window for conflicts.
- **Packet tools are empty:** packet steering runs automatically, so check the terminal for a
  packet-layer or relay error and confirm the game window is connected.
- **Reporting a problem:** include the F9 About dialog info (version, OS, architecture) and open an
  issue at https://github.com/plicey/AquGrim/issues.

AquGrim is released under the MIT License. Mugetsu Web changes are GPL-3.0; see
`res/ruffle/LICENSE_MUGETSU`.
