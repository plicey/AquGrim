# AquGrim manual checklist (Ruffle / Mugetsu)

Automated checks (`npm test`, `npm run lint`, `npm run format:check`, `npm run smoke:client`) cover
contracts, assets and fixtures. Live rendering, real window menus, native dialogs, Ruffle/Mugetsu
playback and a game account still require a human run.

Run on Electron `45.2.1` with the bundled Mugetsu Web/Ruffle engine (no PPAPI plugin). Mark items
with `[x]` when verified; leave `[ ]` if not run yet.

## Before you start

- [ ] `npm install`
- [ ] `npm test`
- [ ] `npm run lint`
- [ ] `npm run format:check`
- [ ] `npm run smoke:client`
- [ ] `npm start`
- [ ] Terminal logs the loopback game origin (`[AquGrim:origin] game origin on
      http://127.0.0.1:<port>`) and `AquGrim client ready; bridge at .../game/aqua-bridge.swf`

## Boot and game bridge

- [ ] The main window opens titled **AquGrim** with the game login screen rendered by Ruffle/Mugetsu
      (no Flash object or native plugin prompt)
- [ ] The game boots through `http://127.0.0.1:<port>`; page, bridge, loader and game share that
      origin and the bridge SWF loads the current game version
- [ ] The game surface fills the window below the chrome strip, letterboxed without stretching
- [ ] Log in and enter the world: the character loads, movement and combat work through the bridge
- [ ] Dev Test (Client → Swf Dev Test): read `world.strFrame`/`world.strMapName`; Call Func
      `world.getQuestValue` with `1`; Get/Set Object reads/writes a reversible field; Format JSON
      and Copy work
- [ ] With no game window open, Dev Test and other game-reading controls report that there is no
      game window instead of hanging or throwing
- [ ] Closing the main game window and launching AquGrim again opens a fresh session; a second
      launch of the same session focuses the existing window
- [ ] **AquGrim → Open Another Instance** starts an isolated window/session without corrupting the
      main instance's settings or login state

## Settings save and restart

- [ ] **Alt+9** opens **AquGrim - Settings** with only **General** and **Keybinds** tabs
- [ ] The save-location line shows the path ending in `AppData/AquaGrim/aquagrim.json` (platform
      equivalent on Linux/macOS)
- [ ] Changing a general option enables **Save Changes**; saving reports success and writes flat
      top-level keys to `aquagrim.json`
- [ ] Changing **Language**, **Game quality**, **Adaptive resolution** or **Show menu above game
      windows** saves; the **Restart AquGrim Now** button restarts and applies the change
- [ ] Existing settings written by an older build still apply: an `aquagrim.json` with values under
      `plugins["grimlite-parity"]` resolves those values when absent at top level, and unknown keys
      are preserved after a save
- [ ] **Reset All to Default** restores defaults without losing unrelated keys in the file
- [ ] Keybind recording works (click Record, press a combination, Esc cancels); saving persists the
      new key after restart

## Custom SWF override

- [ ] Settings → General → **Choose File...** selects a local `.swf`; the status line shows it as
      active and says restart is required
- [ ] Restart: the game window loads the chosen local SWF through the wrapper instead of the
      default bridge game
- [ ] **Remove** removes the override and says restart is required; after restart the default game
      loads again
- [ ] A file manually placed at `<appData>/AquaGrim/custom-game.swf` is picked up on restart
- [ ] A legacy file manually placed at `<appData>/AquaGrim/aqlite_old.swf` is accepted on restart,
      and `custom-game.swf` takes priority when both exist
- [ ] Files with the same names next to the portable app are still found when appData has none

## Custom URL and override precedence

- [ ] Settings → General → **Custom game URL** saves a URL into `aquagrim.json`; restart loads
      that URL instead of the default bridge game
- [ ] Clearing **Custom game URL** and restarting returns to the default bridge game
- [ ] Precedence check: with **both** a custom game URL and an active local SWF file, the **local
      SWF wins** (local SWF beats custom URL, and custom URL beats the default game)
- [ ] An invalid/unreachable custom URL reports a load error rather than silently falling back

## Packet steering

- [ ] Packet steering starts automatically at boot; there is no Settings toggle to enable it
- [ ] Sign in with **Packets → Sniffer** open and Start pressed: the login handshake and later
      movement/combat frames appear in both directions, interleaved in order
- [ ] Sniffer Filter narrows visible rows case-insensitively without dropping captured frames; Clear
      empties the list; Stop/Start resumes without duplicates; multiple Sniffer windows each see
      every frame once
- [ ] **Packets → Spammer** loads/saves a reference-shaped `.xml` in `<appData>/AquGrim/Spammer`
      (default 1000 ms, allowed 100–61000 ms); Send once writes one frame; Start loops through the
      list; Stop stops it; sending with no live relay reports failure rather than pretending
- [ ] **Packets → Tamperer** captures client/server directions independently, filters text, clears,
      and sends edited frames to server/client; injected frames appear in Sniffer on the expected
      side
- [ ] The game remains connected and playable while packet tools are open (relay and steering are
      active)
- [ ] Packet steering failure path: if the relay cannot start, the terminal logs the reason and
      Spammer/Tamperer sends report that no relay is available

## Keybinds, reserved keys and Hotkeys window

- [ ] Settings → Keybinds shows platform-reserved actions (About, Fullscreen, Reload, Reload and
      Clear Cache, Forward, Backward, Help, Settings) and client keybind actions
- [ ] Reserved platform ids are marked/visible and cannot be overwritten by a client binding;
      leaving a key unbound is allowed
- [ ] Platform defaults work in game/browser windows where applicable: Alt+9 Settings, F9 About,
      F11 Fullscreen, F1/Alt+H Help, Ctrl+F5/Ctrl+R Reload, Ctrl+Shift+F5 Reload and clear cache,
      Alt+B Back, Alt+F Forward
- [ ] Client → Hotkeys opens the 23-action list; binding a single key fires the action while the
      app has focus, and **Minimize to tray** works app-wide
- [ ] A key already held by the app or client is refused with the holder's name shown; bare
      Alt/Shift are refused because they cannot register; rebinding replaces the old key
- [ ] Maid's **Unfollow (Alt+Shift+U)** and **StopAttack (Alt+Shift+X)** keys can be moved between
      focus-scoped and global (Global Hotkey box) and survive a restart
- [ ] Help (F1) lists the current displayed platform shortcuts and client action summary

## Client windows

Open each window from both a game window and a browser window where applicable; exactly one
instance opens each time.

- [ ] **Bot Manager** (Bot / Alt+Shift+M): eleven tabs render; Load bot opens a native dialog for
      `.gbot`; editing fields updates the lists; save keeps line endings and omits unchanged default
      keys; Bots tab lists one folder level; dropped `.gbot` opens; colours/font size persist;
      Enable Bot starts/stops a bot and reports its state
- [ ] **Auto Attack** (chrome strip tick / Client → Auto Attack Skill Set): rotation runs, skills
      cast, If/aura conditions and slot 5 potion work, a refused cast is reported and the loop keeps
      going; reloading the game page resets Auto Attack to off
- [ ] **Options** (Alt+Shift+O): seven toggles + walkspeed persist across restart; re-apply loops
      stop when disabled
- [ ] **Loaders/grabbers** (Alt+Shift+L): four loaders and eight grabbers list/open/join as expected
      and export/search/context menus work
- [ ] **Fast travels** (Alt+Shift+T): destinations join or walk appropriately; map bypasser shows
      its packet and Send works
- [ ] **Maid Remake** (Alt+Shift+R): Enable, target, skill list, keys and Save/Load Config work;
      party chat commands and handlers respond; status line updates; yields while the bot engine is
      running
- [ ] **Bank** (Alt+Shift+K) and **Sets**: Bank transfer window lists/transfers items; Sets save,
      load and equip `.gset` files; files round-trip with the reference shape
- [ ] **Cosmetics** (Alt+Shift+C): room players list, Grab fills rows/list, per-slot Set and Equip
      All/Selected work; `.gset` save/load works
- [ ] **Packets** windows (Sniffer, Spammer, Tamperer) behave as checked under Packet steering
- [ ] **Drop Ui**, **Debug Log**, **Notepad**, **Eye Dropper**, **About**, **Swf Dev Test** open
      their pages; native save/open dialogs use `Bots/`, `Sets/`, `Spammer/` and `Config/` under
      the app data directory
- [ ] **Game chrome strip:** Start Bot, Auto Attack, pad/cell pickers, refresh (`x`) and Bank act on
      the game window; controls disable/report clearly when not applicable
- [ ] **Change Launcher Skin** (Hotkeys action) hides/restores the menu bar and strip and returns
      the window to its plain size without stale geometry
- [ ] Feature pages stay usable while the game window is closed/reopened and are not rendered as
      game/SWF windows

## Language, menus and locales

- [ ] Every window has the expected menu structure: top-level **AquGrim** menu (Settings, Open
      Another Instance, Help, About) plus client menus **Bot**, **Packets**, **Options**, **Maid**,
      **About**, **Client**
- [ ] On macOS, the app menu is provided by the OS menu bar and per-window menus remain usable
- [ ] Menu entries open the matching windows; accelerators shown in menus do not double-fire
- [ ] Settings → General → Language offers System default, English and Português (Brasil); switching
      to Português and restarting translates platform menus/dialogs/settings strings while client
      strings fall back to their English catalog where no pt-BR client translation exists
- [ ] Switching back to English/System default and restarting restores the expected language
- [ ] Locale tooling check: `node scripts/make-locale-templates.js` leaves templates unchanged when
      catalogs are current, and `npm run loc` reports counts

## Ruffle / Mugetsu engine and updates

- [ ] Settings → General → **Ruffle Updates** shows the selected engine at startup as bundled
      **Mugetsu Web** (`1.6.0-aqugrim.2`) with its version/fallback information
- [ ] The engine report includes the configured update channel and the bundled fallback; no stock
      Ruffle download is active while the pinned bundled engine is present
- [ ] Game quality (Low/Medium/High/Best) changes rendering after reload/restart; low is the
      default, and **Lower resolution when slow** toggles adaptive resolution without changing game
      timing
- [ ] **Update Ruffle** with the pinned engine reports that the engine is bundled with AquGrim and
      must be updated by updating AquGrim (or reports the same result from the update action);
      no download replaces the pinned engine
- [ ] **Restore Bundled Version** removes any downloaded stock Ruffle files at next restart and
      returns to the bundled engine (if a downloaded stock bundle was present)
- [ ] Ruffle/Mugetsu playback keeps animating while the game window is unfocused, covered or
      minimized (background throttling disabled; game page timers advance)
- [ ] Wayland/compositor stall check (optional): with a compositor that stops pause/resume timing,
      game frames continue at timer fallback pacing instead of freezing
- [ ] Resizing/maximizing the game window keeps the game, strip and menu laid out correctly

## Packaging smoke

- [ ] `npm run smoke:client` reports `smoke-client: all checks passed`
- [ ] `node scripts/verify-staging.js` reports `Staging check passed`
- [ ] `STAGE_ONLY=1 bash scripts/build-arch.sh linux x64` and
      `STAGE_ONLY=1 bash scripts/build-arch.sh win x64` stage successfully and run the staging
      verifier (requires the matching `FlashPlayer/` asset)
- [ ] Optional: `npm run pack`, then confirm the unpacked app contains `src/app/index.js`,
      `src/client/main.js`, `src/client/assets/aqua-bridge.swf`, the client feature pages
      (including `bot-manager.html`), `res/ruffle/engine.json` and no `plugins` directory;
      `AQUASTAR_ASSERT_PACK=1 npm test` passes
