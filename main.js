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

// Helper processes (host.windows.spawnHelperProcess): a plugin script that needs its own
// Electron process. The platform runs it instead of the normal app and knows nothing else.
const helper = require('./res/platform/helper-process.js').resolveHelperScript(process.argv, __dirname);
if (helper.requested) {
    if (!helper.script) {
        console.error('[AquGrim] ' + helper.error);
        app.exit(1);
        return;
    }
    require(helper.script);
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
const keyb          = require('./res/keybindings.js');
// Platform IPC (always registered from main — never by plugins).
const ipcRecording  = require('./res/ipc/recording.js');
// The game window's chrome strip IPC (ticket #45): the platform's own wrapper page asks for the
// strip it must draw and reports the controls the user pressed. Bare, like this module: it
// registers its handlers on require and nothing here calls it afterwards.
require('./res/ipc/game-chrome.js');
// The page agent's half of the same page: a plugin's game-page script posts what its local loop
// saw, and the platform routes it to that plugin's host.gamePage.onMessage.
require('./res/ipc/game-page.js');
const inst          = require('./res/instances.js');
const windowsMenu   = require('./res/windows/menu.js');
const socketProxy   = require('./res/socketProxy.js');
const ruffleUpdate  = require('./res/ruffleUpdate.js');
const constant = require('./res/const.js');
const locale  = require('./res/locale.js');
const platform = require('./res/platform');
const packetLayer = require('./res/platform/packet-layer.js');

const bootPluginDisk = platform.readPluginFlagsFromDisk(
    constant.appDataDirectory,
    process.env
);
const bootFlags = bootPluginDisk.flags;

let activePluginRuntime = null;
let packetLayerState = null;
// One tap per app session: the relay hands it every frame it carries, and plugins holding
// packet-tap subscribe to it (res/platform/packet-tap.js). The listener is the platform's.
const packetTap = platform.createPacketTap({
    onError: function (line) { console.log('[AquGrim:packets] ' + line); }
});

// pluginSystem:false / AQUASTAR_DISABLE_PLUGINS=1 is the emergency "safe mode": only the
// bundled default plugin (the one whose manifest says bundledDefault) is activated, with no
// local plugins and no plugin selector, so a broken local plugin or a bad activePluginId can
// never keep the app from starting.

function activatePlugins() {
    platform.pluginRuntime.setDependencies({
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
        }
    });

    const safeMode = !bootFlags.pluginSystem;
    if (safeMode) {
        console.log('[AquGrim:plugins] pluginSystem disabled — safe mode: bundled default plugin only');
    }

    return platform.activateSelected({
        bundledDir: path.join(__dirname, 'plugins'),
        localDir: path.join(constant.appDataDirectory, 'plugins'),
        enableLocalPlugins: safeMode ? false : bootFlags.enableLocalPlugins,
        allowLocalPluginOverride: safeMode ? false : bootFlags.allowLocalPluginOverride,
        appVersion: constant.appVersion || app.getVersion(),
        appRootPath: constant.appRootPath,
        appDataDirectory: constant.appDataDirectory,
        persistentAppDataDirectory: constant.persistentAppDataDirectory,
        // Saved settings first so plugins can read their own options at activate();
        // boot flags then win for the platform keys.
        safeMode: safeMode,
        platformSettings: Object.assign({}, bootPluginDisk.settings, bootFlags, {
            activePluginId: safeMode ? '' : bootFlags.activePluginId,
            trustedLocalPlugins: (bootPluginDisk.settings &&
                bootPluginDisk.settings.trustedLocalPlugins) || {}
        }),
        legacyIpc: true,
        deps: platform.pluginRuntime.createHostWindowDeps()
    }).then(function (runtime) {
        activePluginRuntime = runtime;
        if (runtime && runtime.host) {
            const state = runtime.host._getState();
            const hooks = state.navigationHooks;
            if (hooks) inst.setNavigationHooks(hooks);

            const pluginInfo = runtime.plugin && runtime.plugin.manifest
                ? {
                    id: runtime.plugin.manifest.id,
                    name: runtime.plugin.manifest.name || runtime.plugin.manifest.id
                }
                : null;
            platform.pluginRuntime.adopt(runtime.host, pluginInfo);
            // Older local SWF file names this plugin used to read (manifest customSwfAliases).
            constant.setCustomSwfAliases(runtime.plugin.manifest.customSwfAliases);
            // The plugin declared its loopback origin during activate() (host.declareGameOrigin
            // starts it there, before this adopt); the trust list must carry the origin URL.
            platform.pluginRuntime.applyFlashTrust(flash);

            platform.menuRegistry.adoptHostState(state, state.menuProviders || null);
            platform.settingsRegistry.adoptHostState(state, pluginInfo);
            if (state.locales) {
                locale.mergePluginLocales(state.locales);
            }
            const reserved = Object.keys(platform.PLATFORM_RESERVED_KEYBIND_IDS);
            const pluginBindIds = Object.keys(state.keybindDefaults || {});
            (state.keybinds || []).forEach(function (binding) {
                if (binding && binding.id && pluginBindIds.indexOf(binding.id) === -1) {
                    pluginBindIds.push(binding.id);
                }
            });
            keyb.setVisibleKeybindIds(reserved.concat(pluginBindIds));
        }
        return runtime;
    }).catch(function (err) {
        console.log('[AquGrim:plugins] Activation failed: ' + (err && err.message ? err.message : err));
        platform.menuRegistry.clear();
        platform.settingsRegistry.clear();
        platform.pluginRuntime.clear();
        return null;
    });
}

flash.appendPerformanceSwitches(app);

async function createWindow () {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        // Screen capture is needed only by AquaStar's own game windows.  Normal
        // browser windows load remote account/wiki pages and must not inherit it.
        const win = BrowserWindow.fromWebContents(webContents);
        const swfUrl = win && win.aquaStarSwfUrl;
        const isGameWindow = typeof swfUrl === 'string' && constant.isRuffleEligible(swfUrl);
        callback(isGameWindow && (permission === 'media' || permission === 'display-capture'));
    });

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

    // Minimal global menu first (Windows). Full plugin menus are per-window via setMenu.
    // Setting ApplicationMenu *after* the first setMenu left the initial window on the
    // stub menu only — order matters.
    if (process.platform === 'darwin') {
        Menu.setApplicationMenu(null);
    } else {
        Menu.setApplicationMenu(Menu.buildFromTemplate([
            { label: 'AquGrim', submenu: [{ role: 'quit' }] }
        ]));
    }

    // Primary URL comes from the active plugin (platform custom SWF / customUrl still win).
    const bootGameUrl = platform.pluginRuntime.getPrimaryUrl();
    if (!bootGameUrl) {
        dialog.showErrorBox('AquGrim',
            'No game plugin could be loaded, so there is nothing to open.\n\n' +
            'Check the console output for "[AquGrim:plugins]" lines, or reinstall AquGrim.');
        app.quit();
        return;
    }

    // webRequest rules go in before the first window loads anything. Steering may bind a loopback
    // listener, so it finishes before the window opens.
    await applySessionRules();
    await socketProxy.start();

    let win = inst.newBrowserWindow(bootGameUrl, true);
    // Re-apply after setApplicationMenu so the first window keeps plugin menu entries.
    inst.applyWindowMenu(win, bootGameUrl);
    
    win.once('ready-to-show', () => {win.show()});  //show launcher only when ready
    
    win.on('closed', () => {
        // Dereference the window object, usually you would store windows
        // in an array if your app supports multi windows, this is the time
        // when you should delete the corresponding element.
        win = null
    })
}

// Platform rules (ad blocking) and the active plugin's rules share one applicator: Electron
// keeps a single listener per webRequest event, so separate registrations would replace
// each other. The platform only supplies the browser's own UA; any UA policy is the plugin's.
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

    const pluginRules = activePluginRuntime && activePluginRuntime.host
        ? (activePluginRuntime.host._getState().sessionRules || [])
        : [];

    // Packet steering (res/platform/packet-layer.js): a plugin declares where its client takes its
    // server list, and the layer returns rules plus the loopback body service those rules route to.
    // Its rules join this single registration; a relay that cannot steer never comes up.
    const packetDeclarations = activePluginRuntime && activePluginRuntime.host
        ? (activePluginRuntime.host._getState().packetSteering || [])
        : [];
    let packetRules = [];
    let responseBody = null;
    if (packetDeclarations.length) {
        try {
            packetLayerState = await packetLayer.createPacketLayer({
                declarations: packetDeclarations,
                // The relay's frames reach plugins only through the tap below, which is what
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
        platform.createPlatformSessionRules().concat(pluginRules).concat(packetRules),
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
  activatePlugins().then(() => {
    createWindow();
  });
})
app.on('will-quit', () => {
  if (suspensionBlocker !== null) powerSaveBlocker.stop(suspensionBlocker);
  keyb.unregisterGlobalShortcuts();
  // No-op if a Ruffle-mode window never started it.
  socketProxy.stop();
  if (activePluginRuntime && activePluginRuntime.module &&
      typeof activePluginRuntime.module.deactivate === 'function') {
    try { activePluginRuntime.module.deactivate(activePluginRuntime.host); }
    catch (e) { console.log('[AquGrim:plugins] deactivate error: ' + e.message); }
  }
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
