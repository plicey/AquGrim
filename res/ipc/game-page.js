// The game-page agent's IPC: the game window's page posts what its local loop saw, and this
// routes it to the active plugin's host.gamePage.onMessage. Only that plugin's own game window
// may post, the same rule the bridge channel follows for calls.
const { ipcMain, BrowserWindow } = require('electron');

ipcMain.on('gamePageMessage', function (event, message) {
    let runtime;
    try {
        runtime = require('../platform').pluginRuntime;
    } catch (error) {
        return;
    }
    const agent = runtime.getGamePage ? runtime.getGamePage() : null;
    if (!agent || typeof agent.onMessage !== 'function') return;
    const win = BrowserWindow.fromWebContents(event.sender);
    const game = runtime.getGameWindow ? runtime.getGameWindow() : null;
    if (!win || !game || win !== game) return;
    try {
        agent.onMessage(message, { win: win });
    } catch (error) {
        console.log('[AquGrim:plugins] gamePage message refused: ' +
            ((error && error.message) || String(error)));
    }
});
