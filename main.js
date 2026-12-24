require('./res/stdio.js');
const {app, session, Menu, BrowserWindow, dialog, powerSaveBlocker}  = require('electron')

const instanceSession = require('./res/instance-session.js');
try {
    instanceSession.configure(app, process.argv);
} catch (error) {
    dialog.showErrorBox('AquGrim', error.message);
    app.exit(1);
    return;
}

// I am honestly surprised we forgot this line.
if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
}

app.allowRendererProcessReuse = false;

const path     = require('path')
const fs       = require('fs');

const flash         = require('./res/flash.js');
const permissionPolicy = require('./res/permission-policy.js');
const keyb          = require('./res/keybindings.js');
// The game window's chrome strip IPC (ticket #45): the platform's own wrapper page asks for the
// strip it must draw and reports the controls the user pressed. Bare, like this module: it
// registers its handlers on require and nothing here calls it afterwards.
require('./res/ipc/game-chrome.js');
// The page agent's half of the same page: the client's game-page script posts what its local loop
// saw, and the platform routes it to the client's gamePage.onMessage.
require('./res/ipc/game-page.js');
const inst          = require('./res/instances.js');
const socketProxy   = require('./res/socketProxy.js');
const ruffleUpdate  = require('./res/ruffleUpdate.js');
const constant = require('./res/const.js');
const locale  = require('./res/locale.js');
const platform = require('./res/platform');
const appRoot = require('./src/app');
const packetLayer = require('./res/platform/packet-layer.js');

const bootSettings = platform.settingsMerge.readSettingsObject([constant.appdataJsonPath]);

let activeBoot = null;
let packetLayerState = null;
// One tap per app session: the relay hands it every frame it carries, and the client
// subscribes to it (res/platform/packet-tap.js). The listener is the platform's.
const packetTap = platform.createPacketTap({
    onError: function (line) { console.log('[AquGrim:packets] ' + line); }
});

function activateApp() {
    platform.runtime.setDependencies({
        instances: inst,
        constant: constant,
        BrowserWindow: BrowserWindow,
        packetTap: packetTap,
        packetLayer: function () { return packetLayerState; },
        // Read live, not captured: the packet layer is composed later, on the way to the first
        // window, so a sender captured here would be null forever. Null means steering is off or
        // did not come up, which is what packets.send reports rather than swallowing the frame.
        packetSender: function () {
            return packetLayerState ? packetLayerState.send : null;
        },
        getCustomUrl: function () {
            return keyb.keybinds && keyb.keybinds.customUrl;
        }
    });

    return appRoot.boot({
        appVersion: constant.appVersion || app.getVersion(),
        appRootPath: constant.appRootPath,
        appDataDirectory: constant.appDataDirectory,
        persistentAppDataDirectory: constant.persistentAppDataDirectory,
        platformSettings: bootSettings,
        log: function (msg) { console.log('[AquGrim] ' + msg); },
        deps: platform.runtime.createWindowDeps()
    }).then(function (booted) {
        activeBoot = booted;
        const state = booted.context.getState();
        if (state.locales) {
            locale.mergeClientLocales(state.locales);
        }
        const reserved = Object.keys(platform.PLATFORM_RESERVED_KEYBIND_IDS);
        const visibleIds = reserved.slice();
        Object.keys(state.keybindDefaults || {}).forEach(function (id) {
            if (visibleIds.indexOf(id) === -1) visibleIds.push(id);
        });
        (state.keybinds || []).forEach(function (binding) {
            if (binding && binding.id && visibleIds.indexOf(binding.id) === -1) {
                visibleIds.push(binding.id);
            }
        });
        keyb.setVisibleKeybindIds(visibleIds);
        return booted;
    });
}

flash.appendPerformanceSwitches(app);

async function createWindow () {
    session.defaultSession.setPermissionRequestHandler(permissionPolicy.createPermissionRequestHandler());

    // Keybindings now in keybindings.js
    const finalkeyb = keyb.addKeybinding();

    // Best-effort background check: it deliberately never delays startup.
    if (!constant.rufflePinned && finalkeyb.ruffleAutoUpdate === true) {
        ruffleUpdate.downloadLatest(
            constant.appDataDirectory,
            finalkeyb.ruffleUpdateChannel,
            path.join(constant.appRootPath, 'res', 'ruffle', 'ruffle.js')
        ).then((result) => {
            if (result && result.restartRequired) {
                const { Notification } = require('electron');
                new Notification({ title: 'AquGrim', body: 'A new Ruffle version was downloaded. Restart AquGrim to apply it.' }).show();
            }
        }).catch((e) => console.log('[AquGrim] Ruffle auto-update failed: ' + e.message));
    }

    // Lang setup. Has to be after Ready event.
    // Prefer explicit Settings → appLanguage over OS locale when set.
    const langPref = finalkeyb.appLanguage;
    const localeId = (!langPref || langPref === 'system') ? app.getLocale() : langPref;
    constant.setLocale(localeId, finalkeyb);

    // Minimal global menu first (Windows). Full menus are per-window via setMenu.
    // Setting ApplicationMenu *after* the first setMenu left the initial window on the
    // stub menu only — order matters.
    if (process.platform === 'darwin') {
        Menu.setApplicationMenu(null);
    } else {
        Menu.setApplicationMenu(Menu.buildFromTemplate([
            { label: 'AquGrim', submenu: [{ role: 'quit' }] }
        ]));
    }

    // Primary URL comes from the client (platform custom SWF / customUrl still win).
    const bootGameUrl = platform.runtime.getPrimaryUrl();
    if (!bootGameUrl) {
        dialog.showErrorBox('AquGrim',
            'The game could not be started, so there is nothing to open.\n\n' +
            'Check the console output or reinstall AquGrim.');
        app.quit();
        return;
    }

    // webRequest rules go in before the first window loads anything. Steering may bind a loopback
    // listener, so it finishes before the window opens.
    await applySessionRules();
    await socketProxy.start();

    let win = inst.newBrowserWindow(bootGameUrl, true);
    // Re-apply after setApplicationMenu so the first window keeps client menu entries.
    inst.applyWindowMenu(win, bootGameUrl);
    
    win.once('ready-to-show', () => {win.show()});  //show launcher only when ready
    
    win.on('closed', () => {
        // Dereference the window object, usually you would store windows
        // in an array if your app supports multi windows, this is the time
        // when you should delete the corresponding element.
        win = null
    })
}

// Platform rules (ad blocking) and the client's session rules share one applicator: Electron
// keeps a single listener per webRequest event, so separate registrations would replace
// each other. The platform only supplies the browser's own UA; any UA policy is the client's.
async function applySessionRules() {
    let swfLogStream = null;
    if (constant.isSwfLogEnabled) {
        var t = new Date();
        var logName = "SWF log " +
            t.getFullYear() + "-" + (t.getMonth() + 1) + "-" + t.getDate() + "_" +
            t.getHours() + "-" + t.getMinutes() + ".txt";
        inst.mkdir(constant.swflogPath);
        swfLogStream = fs.createWriteStream(
            path.join(constant.swflogPath, logName),
            { autoClose: true });
    }

    const appState = platform.runtime.getState() || {};
    const clientRules = appState.sessionRules || [];

    // Packet steering (res/platform/packet-layer.js): the client declares where it takes its
    // server list, and the layer returns rules plus the loopback body service those rules route to.
    // Its rules join this single registration; a relay that cannot steer never comes up.
    const packetDeclarations = appState.packetSteering || [];
    let packetRules = [];
    let responseBody = null;
    if (packetDeclarations.length) {
        try {
            packetLayerState = await packetLayer.createPacketLayer({
                declarations: packetDeclarations,
                // The relay's frames reach the client only through the tap below, which is what
                // keeps one listener in the app and every subscriber read-only.
                onFrame: function (frame) { packetTap.emit(frame); },
                ctx: {
                    defaultUserAgent: session.defaultSession.getUserAgent(),
                    settings: { swfLog: constant.isSwfLogEnabled, packetSteering: keyb.keybinds.packetSteering },
                    logLine: function (line) { console.log('[AquGrim:packets] ' + line); }
                }
            }).start();
            packetRules = packetLayerState.rules;
            responseBody = packetLayerState.responseBody;
        } catch (error) {
            // The client's HTTP-polling fallback is not steered, so a half-working layer must not
            // pretend: report it and carry on with the platform's own rules only.
            console.log('[AquGrim:packets] packet steering unavailable: ' +
                (error && error.message ? error.message : error));
            packetLayerState = null;
        }
    }

    platform.applySessionRules(
        session.defaultSession,
        platform.createPlatformSessionRules().concat(clientRules).concat(packetRules),
        {
            defaultUserAgent: session.defaultSession.getUserAgent(),
            settings: { swfLog: constant.isSwfLogEnabled },
            responseBody: responseBody,
            logLine: function (line) {
                if (swfLogStream) swfLogStream.write(line + '\n');
            }
        }
    );
}

// For anyone looking why we arent sandboxed and neither is AE...
// To look in the filesystem for the flash plugin, it needs the "no sandbox" part.
// If anyone out there think we just dont know about it, uncomment here and see for yourself...
// Game/main windows disable per-window sandbox so PPAPI Flash can load.
//app.enableSandbox();

app.on('second-instance', () => {
  // A duplicate launch of the main session focuses it. Extra instances get their own lock.
  const win = BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
})
let suspensionBlocker = null;
app.on('ready', () => {
  // Allow the display to sleep, but keep game ticks and bots running while the app is away.
  suspensionBlocker = powerSaveBlocker.start('prevent-app-suspension');
  activateApp().then((booted) => {
    if (!booted) {
      app.quit();
      return;
    }
    createWindow();
  }).catch((error) => {
    const message = (error && error.message) || String(error);
    console.log('[AquGrim] Startup failed: ' + message);
    dialog.showErrorBox('AquGrim',
      'The game could not be started.\n\n' + message + '\n\nCheck the console output or reinstall AquGrim.');
    app.quit();
  });
})
app.on('will-quit', () => {
  if (suspensionBlocker !== null) powerSaveBlocker.stop(suspensionBlocker);
  keyb.unregisterGlobalShortcuts();
  // No-op if a Ruffle-mode window never started it.
  socketProxy.stop();
  if (activeBoot) activeBoot = null;
})
app.on('quit', instanceSession.cleanup)
app.on('window-all-closed', () => {
  // On macOS it is common for applications and their menu bar
  // to stay active until the user quits explicitly with Cmd + Q
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})
