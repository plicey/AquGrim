// The game-page agent's IPC: the game window's page posts what its local loop saw, and this
// routes it to the client's internal gamePage.onMessage. Only the client's own game window may
// post, the same rule the bridge channel follows for calls.
const { app, ipcMain, BrowserWindow } = require('electron');

function deliver(sender, message) {
    let runtime;
    try {
        runtime = require('../platform').runtime;
    } catch (error) {
        return;
    }
    const agent = runtime.getGamePage ? runtime.getGamePage() : null;
    if (!agent || typeof agent.onMessage !== 'function') return;
    const win = BrowserWindow.fromWebContents(sender);
    const game = runtime.getGameWindow ? runtime.getGameWindow() : null;
    if (!win || !game || win !== game) return;
    try {
        agent.onMessage(message, { win: win });
    } catch (error) {
        console.log('[AquGrim] gamePage message refused: ' +
            ((error && error.message) || String(error)));
    }
}

ipcMain.on('gamePageMessage', function (event, message) {
    deliver(event.sender, message);
});

// A reload or navigation replaces the game page and destroys the agent in it. Tell the client
// before the navigation so its page-loop state is reset instead of left checked, and the next
// start re-attaches and injects a fresh agent.
app.on('web-contents-created', function (_event, contents) {
    contents.on('did-start-navigation', function (details, url, isInPlace, isMainFrame) {
        const sameDocument = details && typeof details.isSameDocument === 'boolean'
            ? details.isSameDocument
            : isInPlace === true;
        if (sameDocument) return;
        const main = details && typeof details.isMainFrame === 'boolean'
            ? details.isMainFrame
            : isMainFrame;
        if (main === false) return;
        deliver(contents, { type: 'unloading' });
    });
});
