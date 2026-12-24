// Internal app runtime. Holds the client's declared state after the composition root has built
// the app context, and exposes the window/URL/origin helpers the shell needs without knowing any
// game. Electron and app modules are injected so the helpers are testable under plain Node.

const path = require('path');
const fs = require('fs');

let appState = null;
let instancesApi = null;
let constantApi = null;
let BrowserWindowApi = null;
let createOriginProxyApi = null;
let packetTapApi = null;
let resolvePacketSenderApi = null;
let resolvePacketLayerApi = null;
let gameOriginProxy = null;
let gameOriginBaseUrl = '';
let ignoredSettingKeys = [];
let settingsProviderApi = null;

function clear() {
    appState = null;
    gameOriginProxy = null;
    gameOriginBaseUrl = '';
    ignoredSettingKeys = [];
}

function setIgnoredSettingKeys(keys) {
    ignoredSettingKeys = Array.isArray(keys) ? keys.slice() : [];
    return ignoredSettingKeys.slice();
}

function getIgnoredSettingKeys() {
    return ignoredSettingKeys.slice();
}

function setState(state) {
    appState = state || null;
    return appState;
}

function getState() {
    return appState;
}

function setDependencies(deps) {
    deps = deps || {};
    if (deps.instances) instancesApi = deps.instances;
    if (deps.constant) constantApi = deps.constant;
    if (deps.BrowserWindow) BrowserWindowApi = deps.BrowserWindow;
    if (deps.createOriginProxy) createOriginProxyApi = deps.createOriginProxy;
    if (deps.packetTap) packetTapApi = deps.packetTap;
    if (typeof deps.settings === 'function') settingsProviderApi = deps.settings;
    if (typeof deps.getPlatformSettings === 'function') settingsProviderApi = deps.getPlatformSettings;
    // The packet layer is composed after the client registers, so the write path only exists
    // once the app is on its way to the first window. Resolvers keep that live.
    if (deps.packetSender) resolvePacketSenderApi = deps.packetSender;
    if (deps.packetLayer) resolvePacketLayerApi = deps.packetLayer;
}

/**
 * Start the client's loopback origin: the game and the bridge share one origin so the bridge
 * can reach the game's classes. The port is persisted in game-origin-port so Ruffle saves keep
 * the same origin across restarts.
 */
function startGameOrigin(declaration) {
    const declared = declaration || (appState && appState.gameOrigin);
    if (!declared || !Array.isArray(declared.routes) || !declared.routes.length) {
        return Promise.resolve(gameOriginBaseUrl);
    }
    if (gameOriginProxy) return Promise.resolve(gameOriginBaseUrl);
    const create = createOriginProxyApi || require('./origin-proxy.js').createOriginProxy;
    const constant = constantApi || require('../const.js');
    // The page that embeds the game must come from the origin too (same-origin page + SWF),
    // while every other wrapped game window keeps the platform's own file:// page. Files the
    // client declares are served alongside the platform's wrapper and Ruffle files.
    const files = constant.swfWrapperPath ? { '/wrapper.html': constant.swfWrapperPath } : {};
    Object.assign(files, constant.ruffleFiles || {}, declared.files || {});
    const proxy = create({
        routes: declared.routes,
        files: files,
        userAgent: typeof declared.userAgent === 'function' ? declared.userAgent : null,
        // Resolve on each response: the origin starts before the packet layer exists.
        rewriteResponse: function (context, body) {
            const layer = resolvePacketLayerApi && resolvePacketLayerApi();
            const matches = require('./session-rules.js').matchesPattern;
            // Redirects can end outside the initiating request's declared URL pattern.
            const rule = layer && layer.rules.find(function (entry) {
                return entry.urls.some(function (pattern) {
                    return matches(pattern, context.originalUrl || context.url);
                });
            });
            return rule ? rule.onResponseBody(context, body) : undefined;
        },
        log: function (line) { console.log('[AquGrim:origin] ' + line); }
    });
    // Browser save storage belongs to the full origin, including its port.
    const portFile = constant.appDataDirectory && path.join(constant.appDataDirectory, 'game-origin-port');
    let port = 0;
    if (portFile && fs.existsSync(portFile)) {
        port = Number(fs.readFileSync(portFile, 'utf8').trim());
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            throw new Error('Invalid saved game origin port: ' + portFile);
        }
    }
    return Promise.resolve(proxy.listen(port)).then(async function (baseUrl) {
        if (portFile && !port) {
            try { fs.writeFileSync(portFile, new URL(baseUrl).port); }
            catch (error) { await proxy.close(); throw error; }
        }
        gameOriginProxy = proxy;
        gameOriginBaseUrl = baseUrl;
        if (typeof constant.setSwfWrapperBase === 'function') {
            constant.setSwfWrapperBase(baseUrl + '/wrapper.html');
        }
        if (typeof constant.setRuffleWrapperBase === 'function') {
            constant.setRuffleWrapperBase(baseUrl + '/ruffle-wrapper.html');
            require('../socketProxy.js').allowOrigin(baseUrl);
        }
        console.log('[AquGrim:origin] game origin on ' + baseUrl);
        return baseUrl;
    });
}

function stopGameOrigin() {
    const proxy = gameOriginProxy;
    if (gameOriginBaseUrl) require('../socketProxy.js').removeOrigin(gameOriginBaseUrl);
    gameOriginProxy = null;
    gameOriginBaseUrl = '';
    try {
        const constant = constantApi || require('../const.js');
        if (typeof constant.setSwfWrapperBase === 'function') constant.setSwfWrapperBase('');
        if (typeof constant.setRuffleWrapperBase === 'function') constant.setRuffleWrapperBase('');
    } catch (e) { /* no runtime to reset */ }
    return proxy ? Promise.resolve(proxy.close()).catch(function () {}) : Promise.resolve();
}

// Routes a game URL through the local origin: the same paths, other host.
function toLocalOrigin(url) {
    if (!gameOriginBaseUrl || typeof url !== 'string') return url;
    try {
        const target = new URL(url);
        return gameOriginBaseUrl + target.pathname + target.search;
    } catch (e) {
        return url;
    }
}

function getPrimaryGame() {
    return appState && appState.primaryGame ? appState.primaryGame : null;
}

/**
 * Platform-level primary-game overrides, applied on top of the client's declaration: a local
 * SWF file beats customUrl beats the client's primary game.
 */
function getCustomOverrides() {
    let constant = constantApi;
    if (!constant) {
        try { constant = require('../const.js'); } catch (e) { constant = {}; }
    }
    let customUrl = '';
    try {
        const keyb = require('../keybindings.js');
        if (keyb.keybinds && keyb.keybinds.customUrl) customUrl = keyb.keybinds.customUrl;
    } catch (e) { /* keybinds may not be ready */ }
    if (!customUrl && typeof settingsProviderApi === 'function') {
        try {
            const settings = settingsProviderApi() || {};
            if (settings.customUrl) customUrl = settings.customUrl;
        } catch (e) { /* settings may not be ready */ }
    }
    if (!customUrl && constant.customUrl) customUrl = constant.customUrl;
    return {
        customSwfUrl: constant.customSwfUrl || '',
        customSwfBasename: constant.activeCustomSwfPath
            ? path.basename(constant.activeCustomSwfPath) : '',
        customUrl: customUrl
    };
}

/** Resolve the URL for the main/boot game window. */
function getPrimaryUrl() {
    const overrides = getCustomOverrides();
    if (overrides.customSwfUrl) return overrides.customSwfUrl;
    if (overrides.customUrl) return overrides.customUrl;

    const primary = getPrimaryGame();
    if (primary && typeof primary.getUrl === 'function') {
        const url = primary.getUrl();
        // The client may know its hosts are not a plain mirror; ask it before assuming.
        if (typeof primary.toServeFromOrigin === 'function') {
            return primary.toServeFromOrigin(url, gameOriginBaseUrl);
        }
        // A file:// primary is not on the origin's routes.
        return /^https?:/.test(url) ? toLocalOrigin(url) : url;
    }
    return '';
}

/**
 * The game entry that owns a URL, or null. The platform uses it to decide how to open the
 * window (wrap config, standalone) without knowing any game.
 */
function findGameEntry(url) {
    if (typeof url !== 'string' || !url) return null;
    const primary = getPrimaryGame();
    const overrides = getCustomOverrides();
    if (primary) {
        if (overrides.customSwfUrl && url === overrides.customSwfUrl) return primary;
        if (overrides.customSwfBasename && url.indexOf(overrides.customSwfBasename) !== -1) return primary;
        if (overrides.customUrl && url === overrides.customUrl) return primary;
        if (typeof primary.isGameUrl === 'function' && primary.isGameUrl(url)) return primary;
        try {
            if (typeof primary.getUrl === 'function' && url === primary.getUrl()) return primary;
        } catch (e) { /* ignore */ }
    }
    return null;
}

function isGameUrl(url) {
    return findGameEntry(url) !== null;
}

/** Wrap config ({ wmode, scale, preferDirectWmode, ruffleEligible }) of the entry owning url. */
function getWrapForUrl(url) {
    const entry = findGameEntry(url);
    return (entry && entry.wrap) ? entry.wrap : null;
}

function isStandaloneUrl(url) {
    const entry = findGameEntry(url);
    return !!(entry && entry.standalone === true);
}

function getKeybindDefaults() {
    return (appState && appState.keybindDefaults)
        ? Object.assign({}, appState.keybindDefaults)
        : {};
}

function getKeybindAction(id) {
    if (!appState || !Array.isArray(appState.keybinds)) return null;
    for (let i = 0; i < appState.keybinds.length; i++) {
        const binding = appState.keybinds[i];
        if (binding && binding.id === id && typeof binding.action === 'function') {
            return binding.action;
        }
    }
    return null;
}

function listKeybindBindings() {
    return (appState && appState.keybinds) ? appState.keybinds.slice() : [];
}

function getFeatureWindow(id) {
    if (!appState || !Array.isArray(appState.featureWindows)) return null;
    for (let i = 0; i < appState.featureWindows.length; i++) {
        if (appState.featureWindows[i] && appState.featureWindows[i].id === id) {
            return appState.featureWindows[i];
        }
    }
    return null;
}

/** The client's game-window chrome strip declaration, or null. */
function getGameChrome() {
    return (appState && appState.gameChrome) || null;
}

/** The client's game-page agent ({script, onMessage}), or null. */
function getGamePage() {
    return (appState && appState.gamePage) || null;
}

function listFeatureWindows() {
    return (appState && appState.featureWindows)
        ? appState.featureWindows.slice()
        : [];
}

function listMenus() {
    return (appState && Array.isArray(appState.menus))
        ? appState.menus.slice()
        : [];
}

// Menu accelerators + electron-localshortcut can both fire for the same key (especially on
// browser/HTML windows). Collapse duplicate opens within a short window.
const recentActions = {};
const ACTION_DEDUP_MS = 450;

function shouldSkipDuplicate(kind, key) {
    const id = kind + '\0' + String(key || '');
    const now = Date.now();
    const prev = recentActions[id] || 0;
    if (now - prev < ACTION_DEDUP_MS) {
        console.log('[AquGrim] Ignoring duplicate ' + kind + ' for ' + key);
        return true;
    }
    recentActions[id] = now;
    return false;
}

function openPrimaryGame(opts) {
    const instances = instancesApi || require('../instances.js');
    const url = getPrimaryUrl();
    if (shouldSkipDuplicate('window', url)) return null;
    return instances.newBrowserWindow(url, !!(opts && opts.isMainWin));
}

function openUrl(url, mode) {
    mode = mode || 'new-window';
    if (mode === 'external') return openExternal(url);
    const instances = instancesApi || require('../instances.js');
    if (mode === 'in-place') {
        const BW = BrowserWindowApi || require('electron').BrowserWindow;
        const focused = BW && typeof BW.getFocusedWindow === 'function'
            ? BW.getFocusedWindow() : null;
        if (focused && !focused.isDestroyed()) {
            if (shouldSkipDuplicate('navigate', url)) return focused;
            focused.loadURL(url);
            return focused;
        }
    }
    if (shouldSkipDuplicate('window', url)) return null;
    return instances.newBrowserWindow(url);
}

function openExternal(url) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        throw new Error('openExternal requires an http(s) URL');
    }
    if (shouldSkipDuplicate('external', url)) return Promise.resolve(undefined);
    const shell = require('electron').shell;
    return shell.openExternal(url);
}

function openFeatureWindow(featureId) {
    if (shouldSkipDuplicate('feature', featureId)) return null;
    const instances = instancesApi || require('../instances.js');
    if (typeof instances.openFeatureWindow === 'function') {
        return instances.openFeatureWindow(featureId);
    }
    throw new Error('openFeatureWindow not available');
}

function createWindowDeps() {
    return {
        startGameOrigin: startGameOrigin,
        // Subscribing to game traffic shares the app's one tap, never a second listener.
        getPacketTap: function () { return packetTapApi; },
        // The write half: the packet layer that boot built, or null when steering is off.
        getPacketSender: function () {
            return typeof resolvePacketSenderApi === 'function' ? resolvePacketSenderApi() : null;
        },
        openPrimaryGame: openPrimaryGame,
        openUrl: openUrl,
        openFeatureWindow: openFeatureWindow,
        openExternal: openExternal,
        // The bridge channel's two ends: the window holding the game, and the platform's safe
        // page-script runner. Both resolve live, so a reopened window stays reachable.
        getGameWindow: getGameWindow,
        executeJavaScript: function (webContents, source, label) {
            const instances = instancesApi || require('../instances.js');
            return instances.executeJavaScriptSafely(webContents, source, label);
        },
        // The page agent's main-side door: one message to the game window's page.
        sendGamePageMessage: function (message) {
            const win = getGameWindow();
            if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
                return { ok: false, error: 'no game window to send to' };
            }
            win.webContents.send('gamePageMessage', message);
            return { ok: true };
        }
    };
}

/**
 * The window holding the client's game, or null. The client's primary game decides: a window
 * counts when its URL is one the client says is its game, so nothing here knows a game.
 */
function getGameWindow() {
    let BW = BrowserWindowApi;
    if (!BW) {
        try { BW = require('electron').BrowserWindow; } catch (e) { BW = null; }
    }
    if (!BW || typeof BW.getAllWindows !== 'function') return null;
    const windows = BW.getAllWindows().filter(function (win) {
        if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return false;
        const url = win.aquaStarSwfUrl ||
            (win.webContents && typeof win.webContents.getURL === 'function' ? win.webContents.getURL() : '');
        return isGameUrl(url);
    });
    // The most recently created game window is the one a feature window was opened from.
    return windows.length ? windows[windows.length - 1] : null;
}

module.exports = {
    clear: clear,
    setDependencies: setDependencies,
    setIgnoredSettingKeys: setIgnoredSettingKeys,
    getIgnoredSettingKeys: getIgnoredSettingKeys,
    setState: setState,
    getState: getState,
    getPrimaryGame: getPrimaryGame,
    getPrimaryUrl: getPrimaryUrl,
    startGameOrigin: startGameOrigin,
    stopGameOrigin: stopGameOrigin,
    toLocalOrigin: toLocalOrigin,
    isGameUrl: isGameUrl,
    findGameEntry: findGameEntry,
    getWrapForUrl: getWrapForUrl,
    isStandaloneUrl: isStandaloneUrl,
    getKeybindDefaults: getKeybindDefaults,
    getKeybindAction: getKeybindAction,
    listKeybindBindings: listKeybindBindings,
    getFeatureWindow: getFeatureWindow,
    getGameChrome: getGameChrome,
    getGamePage: getGamePage,
    listFeatureWindows: listFeatureWindows,
    listMenus: listMenus,
    openPrimaryGame: openPrimaryGame,
    openUrl: openUrl,
    openExternal: openExternal,
    openFeatureWindow: openFeatureWindow,
    createWindowDeps: createWindowDeps,
    getGameWindow: getGameWindow
};
