// BrowserWindow configs + file:// URLs for every window AquGrim opens. Split out of
// const.js so window-shape concerns live in one place instead of mixed in with app-wide
// constants, keybind defaults, and IPC handlers.
const path     = require('path');
const constant = require('../const.js');

const appRoot   = constant.appRootPath;
const iconPath  = constant.iconPath;
const toFileUrl = constant.toFileUrl;

// Window shapes: "game"/"main" hold the game (no sandbox), anything else is a browser window.
// The game's own content size. A game window's page may also carry the chrome strip above the
// surface (res/windows/game-chrome.js): that page is the one place a strip can be drawn, so the
// window that loads it opens taller, and every other game window keeps this size exactly.
const gameContentSize = { width: 960, height: 550 };

function _getWinConfig(type){
    const isGame = (type == "game" || type == "main");
    return {
        width: gameContentSize.width,
        height: gameContentSize.height,
        useContentSize: true,
        icon: iconPath,
        webPreferences: {
            nodeIntegration: false,
            sandbox: isGame ? false : true,
            webviewTag: false,
            preload: isGame ?
                path.join(appRoot, 'res', 'features', 'capture', 'preload_capture.js') :
                path.join(appRoot, 'res', 'platform', 'preload_browser.js'),
            // Electron plugin content stays enabled on game/browser windows; client feature pages disable it.
            plugins: true,
            contextIsolation: true,
            backgroundThrottling: !isGame
        }
    };
}

// Lazy getters keep the exported configs aligned with const.js values.
Object.defineProperty(exports, 'winConfig', {
    enumerable: true,
    get: function () { return _getWinConfig('win'); }
});
Object.defineProperty(exports, 'mainConfig', {
    enumerable: true,
    get: function () { return _getWinConfig('main'); }
});
Object.defineProperty(exports, 'gameConfig', {
    enumerable: true,
    get: function () { return _getWinConfig('game'); }
});
exports.getWinConfig = _getWinConfig;
exports.gameContentSize = gameContentSize;

// Settings screen - own preload, needed for IPC (read/write aquagrim.json) under contextIsolation.
exports.settingsConfig = {
    width: 640,
    height: 680,
    useContentSize: true,
    icon: iconPath,
    resizable: true,
    webPreferences: {
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        preload: path.join(appRoot, 'res', 'features', 'settings', 'preload_settings.js'),
        plugins: false,
        contextIsolation: true
    }
};
exports.settingsUrl = toFileUrl(path.join(appRoot, 'res', 'features', 'settings', 'settings.html'));

// Local feature windows all use the same singleton lifecycle.  Keeping their
// declarative metadata here prevents every caller from reimplementing it.
exports.featureWindows = {
    settings:  { config: exports.settingsConfig,  url: exports.settingsUrl,  title: 'AquGrim - Settings' }
};
