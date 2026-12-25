# AquGrim client (`src/client/`)

The AquGrim client is the game-specific half of the app. It is loaded once by the internal
composition root `src/app/index.js` and runs inside the Electron `45.2.1` shell. There is one boot
path: the shell knows no game, and the client names the hosts, routes, bridge SWF, menus, keybinds,
feature windows and locale strings.

The game runs through a bundled **Mugetsu Web** engine (a sequential-WASM build of Ruffle) in a
loopback-origin wrapper page; no browser plugin is installed. Developer/architecture notes for the
whole app are in [`../../AGENTS.md`](../../AGENTS.md).

## Entry and wiring

`main.js` exports `register(host)` plus the compatibility identity:

- `CLIENT_ID = 'grimlite-parity'` — keeps the IPC/store/window compatibility names
- `BRIDGE_CALLBACKS` (`bridge-callbacks.js`) — the ExternalInterface names the bridge SWF registers
- `IGNORED_SETTING_KEYS` (`legacy-settings.js`) — retired settings keys ignored on read and never
  written

`register(host)` starts the loopback game origin (`game-origin.js`), declares the primary game
(the bridge SWF at `/game/aqua-bridge.swf`), registers feature windows, menus, keybind defaults and
actions, packet tools, bot engine, chrome strip/game-page agent, locales, tray, and the packet
steering declaration (`packets.js`). `main.js` logs the origin URL and bridge URL.

### Game origin and bridge

Page, bridge SWF, loader and game share one loopback origin (`http://127.0.0.1:<port>`, port
persisted in `<appData>/game-origin-port`). `game-origin.js`:

- maps `/game/...`, `/proxy/content/...`, `/proxy/account/...`, `/gamefiles/...` and `/api/...` to
  the game/account/content hosts
- serves `assets/aqua-bridge.swf` at `/game/aqua-bridge.swf` (override with
  `AQUASTAR_BRIDGE_SWF` while developing the bridge)
- applies the client's launcher User-Agent policy to mirrored hosts
- declares the Ruffle socket server list (`ruffle.js`: same-origin `/game/api/data/servers`,
  fallback hosts, policy port 843, allowed hosts)

The bridge SWF (`bridge/AquaBridge.as`, built to `assets/aqua-bridge.swf`) loads Artix's Loader4
on that origin, waits for `Game.root`, and registers the callbacks listed in
`bridge-callbacks.js`. `bridge.js` is the feature-facing `createGameAccess(host)` adapter;
`game-calls.js` and `loader-surface.js` translate reference-loader names onto the stock game's own
members where the stock game lacks the reference helpers. Features consume the game access object
or the generic `host.bridge` channel, never the raw SWF.

Rebuild the bridge with Apache Flex + JDK 17 (recipe and environment variables are in the header of
`bridge/build.sh`):

```sh
FLEX_HOME=<apache-flex-sdk> JDK_HOME=<jdk> sh src/client/bridge/build.sh
```

### Feature windows

`windows.js` defines all feature windows as sandboxed local HTML pages with a sandbox-safe preload.
Window IDs keep the `grimlite-parity-*` prefix for compatibility:

- `grimlite-parity-bot-manager` (Alt+Shift+M)
- `grimlite-parity-options` (Alt+Shift+O), `grimlite-parity-hotkeys` (Alt+Shift+H)
- `grimlite-parity-packet-logger` / `-packet-spammer` / `-packet-tamperer`
- `grimlite-parity-bank` (Alt+Shift+K), `grimlite-parity-sets`, `grimlite-parity-cosmetics`
  (Alt+Shift+C)
- `grimlite-parity-loaders` (Alt+Shift+L), `grimlite-parity-travels` (Alt+Shift+T)
- `grimlite-parity-maid` (Alt+Shift+R), `grimlite-parity-maid-locked-maps` /
  `-maid-whitelist-maps`
- `grimlite-parity-drop`, `grimlite-parity-devtest`, `grimlite-parity-logs`
- `grimlite-parity-notepad`, `grimlite-parity-eyedropper`, `grimlite-parity-about`
- `grimlite-parity-auto-attack` (Auto Attack skill set editor)

Features:

- **Botting:** `bot/` contains the `.gbot` parser/writer, command catalog, editor, per-window
  runtime/engine, scheduler/session, statements, auras, item/quest commands, misc commands and
  game reads. Bot files use the reference format and stay byte-identical on unchanged save.
- **Auto Attack / chrome strip:** `features/chrome/` + `features/auto-attack/` provide the 27px
  strip above the game surface (Start Bot, Auto Attack, pad/cell pickers, refresh, Bank), skill
  presets, the rotation grammar/runner and the in-page agent. Named presets live in the
  `auto-attack` store; `ClientConfig.cfg` is read as the read-only legacy preset source.
- **Packet tools:** `features/packets/` reads the platform tap (`Sniffer`), writes through the
  relay (`Spammer`), and edits/injects both directions (`Tamperer`). Log formats preserve the
  reference's shape; files use the app data `Spammer/` folder by default.
- **Maid:** `features/maid/` is the party assistant (`Maid Remake`), with its 23-key configuration
  file in `Config/autoload.json`, class presets, handler/auto-zone panels, and two rebindable
  layer shortcuts (`grimliteMaidUnfollow`, `grimliteMaidStopAttack`).
- **Game tools:** `features/loaders/` (four loaders, eight grabbers), `features/travel/` (destinations
  and map bypasser), `features/cosmetics/`, `features/bank/`, `features/sets/`, `features/drops/`,
  `features/options/`, `features/hotkeys/`, `features/notepad/`, `features/eyedropper/`,
  `features/about/`, `features/devtest/`.
- **Locale:** `locales/en-US.js` is merged into the platform catalogs at runtime; `pt-BR` platform
  strings are in `res/po/pt-BR.js`, with `en-US` fallback for missing client strings.

## Bridge callbacks

The ExternalInterface callback names in `bridge-callbacks.js` are probed by the page-side bridge
and must stay in sync with `bridge/AquaBridge.as`:

`getGameObject`, `getGameObjectS`, `setGameObject`, `callGameFunction`, `callGameFunction0`,
`isNull`, `sendClientPacket`, `pollEvents`, `getBridgeFps`, `AttackMonster`,
`AttackMonsterByMonMapId`, `UseSkill`, `ForceUseSkill`, `CancelTargetSelf`, `SetTargetPvP`,
`RejectDrop`, `GetItemTree`, `SetInfiniteRangeEnabled`, `SetWalkSpeedEnabled`,
`SetSkipCutscenesEnabled`, `GetSkipCutscenesStatus`.

Some callbacks take live AS3 objects (monster/action targets, skill casts); those are resolved
in-domain by the bridge movie rather than crossing ExternalInterface. Every other read/write goes
through the loader-name surface or the game's own paths recorded beside each access table in
`bot/items.js`, `bot/session.js`, `features/loaders/game.js`, `features/travel/game-access.js` and
`features/maid/game-access.js`. When the stock game has no equivalent member, the client reports
the missing helper instead of inventing a value.

## Menus, keybinds and packets

`menus.js` contributes Bot, Packets (Sniffer/Spammer/Tamperer), Options, Maid, About and Client
(Fast travels, Loaders/grabbers, Hotkeys, Cosmetics, Sets, Bank, Eye Dropper, Logs, Notepad,
Swf Dev Test, Drop Ui). `keybinds.js` registers client actions and two default layer keybinds for
the Maid. The platform-reserved ids (`settings`, `fullscreen`, `reload`, `reloadCache`, `help`,
`about`, `forward`, `backward`) are defined in `res/platform/keybind-dispatcher.js` and cannot be
overridden by client bindings.

Packet steering is declared in `packets.js` (`steeringDeclarations(baseUrl)`) and starts
automatically with the relay; there is no settings toggle. `host.packets.on('frame')` subscribes to
the single tap; `host.packets.send({ direction, text })` writes one NUL-framed frame through the
relay and throws when no relay exists. The logger subscribes only while watching; the Spammer never
subscribes to the tap.

## Data and compatibility

Client data lives under the app data directory (`appData/AquGrim`). Namespaced stores keep the
exact legacy filenames `aquagrim.grimlite-parity.<namespace>.json` (`options`, `hotkeys`,
`botManager`, `bots`, `sets`, `spammer`, `auto-attack`). User folders/files include `Bots/`,
`Sets/`, `Spammer/`, `Config/autoload.json`, `ClientConfig.cfg` and `game-origin-port`; the
reference `hotkeys.json` is imported only when the hotkeys store is empty. Settings remain in
`<appData>/aquagrim.json`, including the legacy `plugins["grimlite-parity"]` fallback slice, and
custom SWFs use `custom-game.swf` or the legacy `aqlite_old.swf` alias.

IPC channels keep the `plugin:grimlite-parity:<channel>` prefix; feature window IDs keep the
`grimlite-parity-*` prefix; preloads expose `window.aquastar*` APIs. These names are compatibility
contracts and should not be renamed without a migration. `plugin-runtime.test.js` and
`platform-isolation.test.js` guard the wiring and the shell/client boundary.

## Assets and checks

- `assets/aqua-bridge.swf` — built bridge movie, required by staging verification
- `features/bot-manager/bot-manager.html` — representative client feature page checked by staging
- `scripts/smoke-engine.cjs` — hidden-window engine/bridge smoke (see `docs/mugetsu-web.md`)
- `scripts/smoke-page-agent.cjs` — Auto Attack game-page agent smoke

Run `npm test`, `npm run lint`, `npm run format:check` and `npm run smoke:client` from the repo
root. Manual Ruffle/UI validation steps are in
[`../../docs/FLASH_CHECKLIST.md`](../../docs/FLASH_CHECKLIST.md).
