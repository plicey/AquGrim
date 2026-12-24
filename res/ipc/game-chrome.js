// The chrome strip's IPC: the game window's page reads the strip it must draw and reports the
// controls the user pressed. Both ends are the platform's - the page is the platform's wrapper
// and the strip's contents come from the client through the internal context - so this lives in
// the platform's IPC layer rather than inside the client.
const { ipcMain, BrowserWindow } = require('electron');
const { gameChrome } = require('../windows/game-chrome.js');

function windowOf(event) {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win && !win.isDestroyed() ? win : null;
}

ipcMain.handle('getGameChromeView', function (event) {
    return gameChrome().pageView(windowOf(event));
});

ipcMain.handle('getGameChromeStatus', function (event) {
    return gameChrome().status(windowOf(event));
});

ipcMain.handle('gameChromeAction', function (event, id, args) {
    return gameChrome().dispatch(windowOf(event), id, args);
});

ipcMain.handle('setGameRenderScale', function (event, value) {
    const win = windowOf(event);
    if (!win) return { ok: false, error: 'this page has no game window' };
    return { ok: true, value: gameChrome().setRenderScale(win, value) };
});

ipcMain.on('inheritGameStorage', function (event) {
    event.returnValue = event.senderFrame === event.sender.mainFrame
        ? require('../instance-session.js').takeInheritedStorage(event.senderFrame.url) : null;
});
