const { ipcRenderer, contextBridge } = require("electron");

// A new local origin cannot read the parent origin's Ruffle saves.
if (/\/ruffle[-_]wrapper\.html$/.test(window.location.pathname)) {
  const entries = ipcRenderer.sendSync('inheritGameStorage');
  if (entries) entries.forEach(function (entry) { localStorage.setItem(entry[0], entry[1]); });
}

// The chrome strip the game window may carry above the Flash surface (ticket #45). The page is
// the platform's own wrapper (res/swf_wrapper.html) and draws whatever the active plugin
// declared: this exposes the two calls, and pushes a new view whenever the layout changes.
contextBridge.exposeInMainWorld("aquastarChrome", {
  getView: function () { return ipcRenderer.invoke("getGameChromeView"); },
  status: function () { return ipcRenderer.invoke("getGameChromeStatus"); },
  action: function (id, args) { return ipcRenderer.invoke("gameChromeAction", id, args); },
  setRenderScale: function (value) { return ipcRenderer.invoke("setGameRenderScale", value); },
  onView: function (listener) {
    const wrapped = function (_event, view) { listener(view); };
    ipcRenderer.on("gameChromeView", wrapped);
    return function off() { ipcRenderer.removeListener("gameChromeView", wrapped); };
  }
});

// The plugin's page agent (host.gamePage) talks to its main-process half through this channel;
// the platform routes it to the active plugin's gamePage.onMessage and nowhere else.
contextBridge.exposeInMainWorld("aquastarGamePage", {
  post: function (message) { ipcRenderer.send("gamePageMessage", message); },
  on: function (listener) {
    const wrapped = function (_event, message) { listener(message); };
    ipcRenderer.on("gamePageMessage", wrapped);
    return function off() { ipcRenderer.removeListener("gamePageMessage", wrapped); };
  }
});
